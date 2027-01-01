#!/usr/bin/env node
/**
 * Publish/update gittr NIP-51 mute list (kind 10000) — MERGE p tags, do not replace.
 * Run on server: node /opt/ngit/scripts/publish-gittr-pages-mutelist.cjs
 */
const fs = require("fs");
const path = require("path");

function loadNostrTools() {
  const candidates = [
    "nostr-tools",
    path.join(__dirname, "../ui/node_modules/nostr-tools"),
    "/opt/ngit/ui/node_modules/nostr-tools",
  ];
  for (const candidate of candidates) {
    try {
      return require(candidate);
    } catch {
      // try the next install location
    }
  }
  throw new Error("Cannot find nostr-tools (install ui deps or set NODE_PATH)");
}

const {
  finishEvent,
  nip19,
  SimplePool,
  getPublicKey,
  verifySignature,
} = loadNostrTools();

const MUTE_LIST_KIND = 10000;
const COMPROMISED_PLATFORM_PUBKEY =
  "9f07e82e3af121ec0172233d5eff87a914f28a0e3bba809983fc5050299900b8";
const MUTE_NSEC_FILE =
  process.env.GITTR_PAGES_MUTE_NSEC_FILE ||
  "/opt/ngit/infra/nsite-gateway/.gittr-pages-mute-nsec";

const UI_ENV = process.env.UI_ENV_LOCAL || "/opt/ngit/ui/.env.local";
const RELAYS = (
  process.env.NOSTR_RELAYS ||
  "wss://relay.gittr.space,wss://relay.damus.io,wss://relay.primal.net,wss://purplepag.es,wss://nos.lol,wss://relay.nostr.band"
)
  .split(/[\s,;]+/)
  .map((s) => s.trim())
  .filter(Boolean);

function nsecFromEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return "";
  const text = fs.readFileSync(filePath, "utf8");
  const m = text.match(/^NOSTR_NSEC=(.+)$/m);
  if (!m) return "";
  return m[1].trim().replace(/^["']|["']$/g, "");
}

function readNsec() {
  const candidates = [
    process.env.GITTR_PAGES_MUTE_NSEC || "",
    process.env.CURATION_USER || "",
    fs.existsSync(MUTE_NSEC_FILE)
      ? fs.readFileSync(MUTE_NSEC_FILE, "utf8").trim()
      : "",
    nsecFromEnvFile(UI_ENV),
  ];
  for (const raw of candidates) {
    if (!raw.startsWith("nsec1")) continue;
    const decoded = nip19.decode(raw);
    if (decoded.type !== "nsec") throw new Error("Invalid nsec");
    return decoded.data;
  }
  throw new Error(
    "Set GITTR_PAGES_MUTE_NSEC, or put the current platform nsec in the mute nsec file / ui/.env.local",
  );
}

function blocklistHexFromUiEnv() {
  if (!fs.existsSync(UI_ENV)) return [];
  const text = fs.readFileSync(UI_ENV, "utf8");
  const m = text.match(/^NEXT_PUBLIC_PUBLISHER_BLOCKLIST=(.+)$/m);
  const raw = m?.[1];
  if (!raw) return [];
  let v = raw.trim();
  if (
    (v.startsWith('"') && v.endsWith('"')) ||
    (v.startsWith("'") && v.endsWith("'"))
  ) {
    v = v.slice(1, -1);
  }
  const hex = [];
  for (const p of v.split(/[\s,;]+/).filter(Boolean)) {
    if (/^npub1/i.test(p)) {
      const decoded = nip19.decode(p);
      if (decoded.type === "npub") {
        hex.push(decoded.data.toLowerCase());
      }
    } else if (/^[0-9a-f]{64}$/i.test(p)) {
      hex.push(p.toLowerCase());
    }
  }
  return hex;
}

function parsePMutedPubkeys(event) {
  const out = [];
  for (const tag of event.tags || []) {
    if (tag[0] === "p" && tag[1] && /^[0-9a-f]{64}$/i.test(tag[1])) {
      out.push(tag[1].toLowerCase());
    }
  }
  return out;
}

/** nsite-gateway uses getReplaceable(Mutelist, pubkey) → default NIP-33 identifier `d=""`. */
function listDIdentifier(event) {
  const d = (event.tags || []).find((t) => t[0] === "d");
  return d ? d[1] ?? "" : "";
}

function isDefaultMuteList(event) {
  return listDIdentifier(event) === "";
}

function mergePTags(existingP, toAdd) {
  const seen = new Set(existingP.map((p) => p.toLowerCase()));
  const merged = [...existingP];
  for (const pk of toAdd) {
    const lower = pk.toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      merged.push(lower);
    }
  }
  return merged;
}

async function main() {
  const sk = readNsec();
  const pubkey = getPublicKey(sk);
  console.log("Curator pubkey:", pubkey);
  if (pubkey === COMPROMISED_PLATFORM_PUBKEY) {
    throw new Error(
      "Refusing to sign the mute list with the compromised platform key",
    );
  }

  const pool = new SimplePool();
  const blocklist = blocklistHexFromUiEnv();
  console.log("Blocklist pubkeys to ensure:", blocklist.length);

  const got = await pool.get(RELAYS, {
    kinds: [MUTE_LIST_KIND],
    authors: [pubkey],
    limit: 10,
  });
  const events = got == null ? [] : Array.isArray(got) ? got : [got];

  let existingP = [];
  let nonPTags = [];
  let content = "";
  if (events.length) {
    events.sort((a, b) => b.created_at - a.created_at);
    const defaultLists = events.filter(isDefaultMuteList);
    const latest =
      defaultLists[0] ||
      events.find((e) => listDIdentifier(e) === "gittr-pages-curation") ||
      events[0];
    existingP = parsePMutedPubkeys(latest);
    // Merge p tags from any older lists (e.g. mistaken d=gittr-pages-curation publish).
    for (const ev of events) {
      if (ev === latest) continue;
      existingP = mergePTags(existingP, parsePMutedPubkeys(ev));
    }
    nonPTags = latest.tags.filter((t) => t[0] !== "p" && t[0] !== "d");
    content = latest.content || "";
    console.log(
      "Existing p tags (default d=\"\" list + merged):",
      existingP.length,
    );
  } else {
    console.log("No existing mute list — creating new");
  }

  const mergedP = mergePTags(existingP, blocklist);
  // Default NIP-33 identifier for the primary mute list (gateway getReplaceable).
  const tags = [["d", ""], ...nonPTags, ...mergedP.map((p) => ["p", p])];

  const event = finishEvent(
    {
      kind: MUTE_LIST_KIND,
      created_at: Math.floor(Date.now() / 1000),
      tags,
      content,
    },
    sk
  );

  if (!verifySignature(event)) {
    throw new Error("Signed event failed local verification");
  }

  console.log("Publishing kind 10000 with", mergedP.length, "public p tags");
  for (const hex of mergedP) {
    console.log(" ", nip19.npubEncode(hex), hex);
  }
  const results = await Promise.all(
    RELAYS.map(
      (url) =>
        new Promise((resolve) => {
          pool
            .ensureRelay(url)
            .then((relay) => {
              const pub = relay.publish(event);
              const done = (status, detail) => {
                console.log(" ", url, status, detail || "");
                resolve({ url, status });
              };
              pub.on("ok", () => done("ok"));
              pub.on("failed", (reason) => done("failed", reason));
              setTimeout(() => done("timeout"), 12_000);
            })
            .catch((e) => {
              console.log(" ", url, "connect-error", String(e?.message || e));
              resolve({ url, status: "connect-error" });
            });
        })
    )
  );

  const ok = results.filter((r) => r.status === "ok").length;
  console.log("Relay OK:", ok, "/", RELAYS.length);
  console.log("Event id:", event.id);

  await new Promise((r) => setTimeout(r, 3000));
  const check = await pool.get(RELAYS, { ids: [event.id] });
  console.log(check ? "Verified on relay" : "WARNING: event id not found on relays yet");

  pool.close(RELAYS);
  if (ok === 0) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
