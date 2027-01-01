# gittr Pages — gateway curation and blocklist

Pages and the website hide **pubkeys** (kind `10000`). The relay’s IP block list is a different thing: those addresses are published as draft NIP-1B kind `31984` reports. See [NIPS_AND_EVENT_KINDS.md](NIPS_AND_EVENT_KINDS.md).

## Who publishes what?

| Thing | Who signs it | Where it lives |
|-------|----------------|----------------|
| **`NEXT_PUBLIC_PUBLISHER_BLOCKLIST`** | Nobody — it is **gittr config** in `ui/.env.local` (not a Nostr event). | Server only. Used by explore/repos/sitemap and as input when publishing the mute list. |
| **Kind `10000` mute list** | **gittr operator** identity (`gittr@gittr.space`, pubkey in `.well-known/nostr.json`). | On **Nostr relays** — the gateway reads it. |
| **Gateway `CURATION_USER`** | N/A — env tells the gateway **which pubkey’s** mute list to load. | `/opt/ngit/infra/nsite-gateway/.env` only. Can be **hex/npub** or **`nsec1…`** (server only; upstream uses nsec to decrypt hidden mutes if any). |

hzrd149 did **not** invent kind `10000`. It is **[NIP-51](https://github.com/nostr-protocol/nips/blob/master/51.md)** (standard Nostr lists). His gateway (**v3.6.2+**) added **curation**: with **`CURATION_USER`**, the gateway **loads** a curator’s kind `10000` list from relays and hides public **`p`** tags from the built-in home page and **`/status`**. We use that in production.

What **we** added on top: apply the same mutes on **`manifests.json`**, merge **`PUBLISHER_BLOCKLIST`** into the operator’s kind `10000` via **`scripts/publish-gittr-pages-mutelist.cjs`**, and **`GITTR_SYNC_MUTED_PUBKEYS`** on deploy until relays have caught up (`src/helpers/gittr-muted-pubkeys.ts`).

A muted pubkey is **not served**. `*.pages.gittr.space` returns **410** before any blob is fetched, including snapshot hostnames once the event author is known. Hiding the directory row is not enough: Pages streams files from whatever Blossom server the site lists, so a blossom.gittr.space upload ban still left the site online on Hetzner’s IP. Blossom upload restrictions and Pages serving are separate. Blocking a publisher means the blocklist (gateway env) **and** a gateway rebuild, then restart. An exact nginx `server_name` returning 410 is the extra lock for a hostname that must stay dead even if the gateway is briefly on the old image.

hzrd149’s gateway **does not publish** mute lists — only **reads** them. Optional **`CACHE_RELAYS=ws://localhost:4869`** caches fetched events; it is not a publish pipeline. gittr publishes to the public relays in `NOSTR_RELAYS` when you run the publish script.

## Merge vs replace (like follow list)

NIP-51 mute lists are **replaceable events** (one current list per `d` tag per author). When you update, you publish a **new** kind `10000` whose tags must include:

1. **All existing public `p` tags** you still want, plus  
2. **Any new `p` tags** to add.

If you publish a list with **only** the new pubkey, you **replace** the whole list and drop previous mutes — the same mistake as early follow-list bugs. The script **`scripts/publish-gittr-pages-mutelist.cjs`** fetches the latest list from relays, **merges** `p` tags with `NEXT_PUBLIC_PUBLISHER_BLOCKLIST`, then publishes.

**Important:** nsite-gateway loads the curator list with **`getReplaceable(Mutelist, pubkey)`** — the **default** NIP-33 identifier **`d=""`**, not a custom name. A mute list published with `d=gittr-pages-curation` is ignored by the gateway until republished with `d=""`.

## Server setup (no secrets in GitHub)

1. **Gateway `.env`** (from `gittr-pages.production.env` + deploy):
   - `CURATION_USER` = **hex or npub only** on the gateway (reads the list). Put **`nsec1…` only in a server file** used by the publish script (`GITTR_PAGES_MUTE_NSEC` or `CURATION_USER` when running `publish-gittr-pages-mutelist.cjs`), not required in the running gateway if all mutes are public `p` tags.
   - Using **`nsec` in gateway `CURATION_USER`** makes the gateway try to **decrypt hidden mutes**; a broken encrypted list can log `Failed to load curator mute list` even when public `p` tags are fine.
   - `GITTR_SYNC_MUTED_PUBKEYS=…` — optional backup until the mute list is on relays (deploy syncs from blocklist).

2. **Publish / update the mute list** (once per blocked pubkey). Adding a pubkey to `NEXT_PUBLIC_PUBLISHER_BLOCKLIST` hides it on the website and, after gateway sync, returns Pages **410**. That env change does **not** update the public Nostr mute list. Run the publish script after every blocklist change, signed with the **current** platform key (`gittr@gittr.space` in `.well-known/nostr.json`). Gateway `CURATION_USER` is hex, so do not export that hex as the signing secret.

   ```bash
   export GITTR_PAGES_MUTE_NSEC="$(tr -d '\n\r ' </opt/ngit/infra/nsite-gateway/.gittr-pages-mute-nsec)"
   export NOSTR_RELAYS="wss://relay.gittr.space,wss://relay.damus.io,wss://relay.primal.net,wss://purplepag.es"
   node /opt/ngit/scripts/publish-gittr-pages-mutelist.cjs
   cd /opt/ngit/infra/nsite-gateway && docker compose -f docker-compose.yml -f docker-compose.gittr-gateway.yml up -d
   ```

   `relay.gittr.space` stores kind `10000` only when **`10000` is in Pyramid `open_kinds_spec`**. The mute nsec file must match the live platform key, not a rotated-away key.

3. **Restart gateway** after publish so it reloads the mute list (or wait for `CURATION_REFRESH`, default 600s).

## Docker image vs `.env`

| Piece | Role |
|-------|------|
| **Docker image** | Program code (upstream v3.6.2 + thin overlay). |
| **`.env` on server** | Relays, `PUBLIC_DOMAIN`, **`CURATION_USER`**, sync hex list. |

## What still uses `PUBLISHER_BLOCKLIST` on gittr.space

Explore, home, repositories, apps, sitemap — the Next.js app does not read the gateway mute list. Keep the env blocklist there unless you add those pubkeys only to kind `10000`.

## Static files and 502

See previous sections in this file: `index.html` for `/`; other assets only if listed in the manifest; 502 = Blossom/storage failure, not curation.
