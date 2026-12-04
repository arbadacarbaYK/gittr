import { NIP34_DISCOVERY_RELAYS } from "./nip34-discovery-relays";
import { getDefaultRelayUrls } from "./relay-env";

export type RelayWriteResult = {
  url: string;
  ok: boolean;
  message: string;
};

/** What to tell the person who just pushed. */
export function describeRelayWrite(body: {
  acceptedRelays?: string[];
  relays?: RelayWriteResult[];
}): string {
  const accepted = body.acceptedRelays || [];
  const own = accepted.some((url) => url.includes("relay.gittr.space"));
  if (own) {
    return "Saved on relay.gittr.space. Homepage and Explore can list this push.";
  }
  if (accepted.length > 0) {
    return "Saved on other relays. relay.gittr.space did not accept it, so the homepage may lag.";
  }
  const ownReason = body.relays?.find((row) =>
    row.url.includes("relay.gittr.space")
  )?.message;
  if (ownReason) {
    return `No relay stored this event. Our relay said: ${ownReason}`;
  }
  return "No relay stored this event. The homepage will keep the previous date.";
}

const OWN_RELAY = "wss://relay.gittr.space";

/** Our relay first, then the relays the homepage and Explore actually read. */
export function relaysForAcceptedRepoEvent(): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of [OWN_RELAY, ...getDefaultRelayUrls(), ...NIP34_DISCOVERY_RELAYS]) {
    const url = String(raw || "")
      .trim()
      .replace(/\/+$/, "");
    if (!url.startsWith("wss://") || seen.has(url)) continue;
    seen.add(url);
    out.push(url);
  }
  return out;
}

function eventIsPublishable(event: unknown): event is Record<string, unknown> {
  if (!event || typeof event !== "object") return false;
  const ev = event as Record<string, unknown>;
  return (
    typeof ev.id === "string" &&
    ev.id.length === 64 &&
    typeof ev.sig === "string" &&
    ev.sig.length === 128 &&
    typeof ev.pubkey === "string" &&
    typeof ev.kind === "number"
  );
}

function publishOne(
  url: string,
  event: Record<string, unknown>,
  timeoutMs: number
): Promise<RelayWriteResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean, message: string) => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch {
        /* already closed */
      }
      resolve({ url, ok, message });
    };
    const timer = setTimeout(
      () => finish(false, "timed out waiting for OK"),
      timeoutMs
    );
    let ws: WebSocket;
    try {
      ws = new WebSocket(url);
    } catch (error) {
      clearTimeout(timer);
      resolve({
        url,
        ok: false,
        message: error instanceof Error ? error.message : "could not connect",
      });
      return;
    }
    ws.onopen = () => {
      try {
        ws.send(JSON.stringify(["EVENT", event]));
      } catch (error) {
        clearTimeout(timer);
        finish(
          false,
          error instanceof Error ? error.message : "could not send"
        );
      }
    };
    ws.onmessage = (message) => {
      try {
        const frame = JSON.parse(String(message.data));
        if (frame?.[0] !== "OK" || frame?.[1] !== event.id) return;
        clearTimeout(timer);
        finish(frame[2] === true, String(frame[3] || ""));
      } catch {
        /* ignore non-json */
      }
    };
    ws.onerror = () => {
      clearTimeout(timer);
      finish(false, "connection failed");
    };
  });
}

/**
 * Write a signed event from the server. The browser pool often never
 * delivers the announcement, while the bridge still accepts the same event.
 * Homepage and Explore only read relays, so the server has to store it.
 */
export async function republishEventToRelays(
  event: unknown,
  relays: string[] = relaysForAcceptedRepoEvent(),
  timeoutMs = 6000
): Promise<RelayWriteResult[]> {
  if (!eventIsPublishable(event)) return [];
  const urls = relays.filter((url) => url.startsWith("wss://"));
  return Promise.all(urls.map((url) => publishOne(url, event, timeoutMs)));
}
