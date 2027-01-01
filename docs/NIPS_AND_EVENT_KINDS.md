# NIPs and Event Kinds Used in gittr.space

This document lists all Nostr Improvement Proposals (NIPs) and event kinds used by gittr.space.

**Canonical NIP / kind reference (nostr schemata on gittr):** [schemata README](https://gittr.space/npub1zafcms4xya5ap9zr7xxr0jlrtrattwlesytn2s42030lzu0dwlzqpd26k5/schemata?file=README.md) — e.g. [NIP-34](https://gittr.space/npub1zafcms4xya5ap9zr7xxr0jlrtrattwlesytn2s42030lzu0dwlzqpd26k5/schemata?file=README.md&path=nips%2Fnip-34), [NIP-25](https://gittr.space/npub1zafcms4xya5ap9zr7xxr0jlrtrattwlesytn2s42030lzu0dwlzqpd26k5/schemata?file=README.md&path=nips%2Fnip-25), [NIP-51](https://gittr.space/npub1zafcms4xya5ap9zr7xxr0jlrtrattwlesytn2s42030lzu0dwlzqpd26k5/schemata?file=README.md&path=nips%2Fnip-51).

## Interop Baseline (ngit and other Nostr git clients)

To keep event behavior consistent with other major NIP-34 clients (including ngit and other Nostr git clients), gittr enforces these interoperability rules:

- For kind `1621` (issues), required NIP-34 tags are always present: `a`, `r`, `p`, `subject`.
- For kind `1617` (patches), required NIP-34 tags are always present: `a`, `r`, `p`.
- For kind `1618` (pull requests), required NIP-34 tags are always present: `a`, `r`, `p`, `subject`, `c`, and at least one `clone`.
- Repository references use canonical repo identifiers (`repositoryName` / `d` tag identity), so `a` tags stay consistent across clients.
- NIP-22 comment threading for discussion replies preserves real parent references (`E/K/P` root + `e/k/p` parent), so nested threads render correctly in external clients.
- NIP-51 git follow lists (`kind:10018`) are used for followed repositories (`a` tags to `30617` addresses).
- NIP-32 label overlays (`kind:1985`) are supported for post-creation metadata overlays (labels and subject-style updates).
- Experimental `kind:1624` cover notes are treated as optional/non-blocking (feature-flagged behavior).

## Standard NIPs

### NIP-01: Basic Protocol

- **Purpose**: Core Nostr protocol (events, relays, subscriptions)
- **Usage**: All Nostr communication
- **Event Kinds**: All kinds

### NIP-11: Relay Information Document

- **Purpose**: Relay metadata and capabilities
- **Usage**: `/api/nostr/info` endpoint returns NIP-11 document
- **Features**: Lists supported GRASP versions, event kinds, git server URL

### NIP-19: bech32-encoded entities

- **Purpose**: Human-readable encoding of pubkeys, event IDs, etc.
- **Usage**:
  - `npub1...` for user profiles
  - `note1...` for event IDs
  - `nprofile1...` for profiles with relays

### NIP-25: Reactions

- **Purpose**: Event reactions (likes, stars)
- **Usage**: Repository stars
- **Event Kind**: `7` (KIND_REACTION)

### NIP-33: Parameterized Replaceable Events

- **Purpose**: Replaceable events with parameters
- **Usage**: NIP-34 repository events (kind 30617)
- **Event Kind**: `30617` (KIND_REPOSITORY_NIP34)

### NIP-34: Replaceable Events

- **Purpose**: Replaceable events (can be updated)
- **Usage**: Repository announcements (primary method)
- **Event Kind**: `30617` (KIND_REPOSITORY_NIP34)
- **Tags**: `d` (identifier), `name`, `description`, `clone[]`, `relay[]`, etc.

### NIP-82 (draft): Software applications

- **Purpose**: Describe installable software on Nostr: application metadata (`32267`), releases (`30063`), and file assets (`3063`) with hashes and optional URLs (e.g. Blossom or HTTPS). Same event family used by **Zapstore**.
- **Usage in gittr**: The **`/apps`** directory and the repo **Releases** tab both read these kinds. The hub paints the first page of cards then Load more (same window as `/pages`) so chrome navigation stays responsive. Search only hides cards — the live 4000/12000 scrape used to keep running anyway and starve owner-name / header clicks; `/apps` now paints from the server catalog snapshot and pauses catalog updates on leave. **Listed** is unique `pubkey` + app id (`d`). Zapstore’s relay **CLOSED** a kinds-only `limit: 4000` REQ as “filters are too vague” (max kinds-only page is **50**), so gittr used to list only what backup relays had (~509) while two new Zapstore cards were just republishes inside that window. The catalog now **pages** Zapstore with `limit: 50` + `until`, unions with `ui/data/software-catalog-snapshot.json`, slims `raw` so the JSON stays under Next’s 4MB warning, and the hub polls every 8s while that walk is in progress (then every 150s). After a full walk **Listed** can sit around **~3300** because Zapstore’s indexer pubkey republishes a large mobile catalog (~3000 of the cards) — that is still unique publisher+id in **one** merge with every other kind 32267 gittr finds, not Zapstore-count plus a second pile and not 509×5. Republishing the same package id still updates the card without +1. The union snapshot keeps the **oldest** `until` so a later first-wave scrape cannot rewind the cursor. NIP-09 kind 5 is stored on the snapshot (`deletedEventAuthors`) and `/apps` always watches kind 5 even when the server catalog is healthy; only the same author can hide their card. Catalog relays include **`wss://relay.zapstore.dev`**, **`wss://nos.lol`**, **`wss://relay.ngit.dev`**, and `NEXT_PUBLIC_NOSTR_RELAYS` (plus user relays) so Blossom-backed assets resolve like Zapstore / gitworkshop. Download uses the **`url`** on kind `3063` when present (typical for APKs on Blossom or a forge CDN). Gittr does **not** host APKs for this view unless the publisher pointed `url` at your infrastructure. Cards show **kind 0** profile names (and **`p`** attribution tags when present), optional **`license`** (SPDX), and **GitHub stars/forks** when `repository` is a **github.com** URL (server **`POST /api/github/public-repo-stats`**, uses **`GITHUB_PLATFORM_TOKEN`** if set). A **Repo** button is the source you can audit: gittr Code (`/{npub}/{repo}`) when the event has NIP-34 `a` = `30617:<hex>:<repo>` or a gittr.space repository URL, otherwise the NIP-82 `repository` tag (Zapstore’s cloneable git URL — present on almost every listing). Catalog slim keeps that `a` tag (dropping it used to wipe the gittr Code path after a kind-5 refresh). The official gittr listing also gets that path from the operator pubkey + app id when the tag is missing. **Releases** is the forge downloads page when gittr can name one that is not the tree. Catalog slim keeps that `a` tag (it used to drop it, then a kind-5 refresh reparsed every card without **Repo**, including official `space.gittr.app`). The official gittr listing also gets that path from the operator pubkey + app id when the tag is missing.
- **Repo Code About / Releases tab**: The Code-tab **Links** row shows the catalog **app name** (same as `/apps`) and points at `/apps/<id>` (legacy `/apps?q=<id>` still resolves). It is hydrated for every visitor from the last Push and/or the author-scoped catalog — `announcedAppId` is only a local Push hint, not required to *see* the link. Duplicate App rows for the same package id (local vs production origin, catalog vs stored) collapse to one. The **Releases** tab lists **forge** Releases (when a GitHub/Codeberg/GitLab `sourceUrl` exists) **and/or** NIP-82 releases for that owner/repo (matched via `a`=`30617:…`, fuzzy `i` / app id, or stored `announcedAppId`). A forge `sourceUrl` is **not** required to *read* Blossom releases — only for gittr’s **Announce** publish path. **New listing** on that tab is browser notes only (no file attach, no Nostr publish). Nostr-only repos cannot announce an installer from gittr until a hashed file source exists (Blossom upload is not built yet). Announcing does **not** put the APK into the git file tree.
- **Owner announce (no gittr hosting)**: Same NIP-82 trio (kinds `32267` / `30063` / `3063`) from Code sidebar **Nostr Apps** (always the **latest** forge Release tag) or Releases → **Announce on Nostr** on a chosen tag — never a tagless app. Same form as the sidebar (`1.0.0` matches GitHub `v1.0.0`). gittr reads the linked forge’s **Releases** API (GitHub / Codeberg / GitLab) — not a git branch — requires at least one **announceable binary** (APK, AppImage, DMG, linux `tar.gz`, MSI/EXE, IPA, …), hashes it server-side without storing the file, then the owner signs. Default asset `url` is the forge’s public download URL. Optional **pin to public Blossom** (`POST /api/repo/forge-release-blossom-pin`) streams that same file to **`https://blossom.primal.net`**, **`https://blossom.ditto.pub`**, and the third public Blossom host on the server allowlist using a signed kind `24242` (`t=upload`, `x=<sha256>`, `expiration`, optional `server`). gittr never writes the bytes to disk. Third-party Apps/APKs are **never** uploaded to **`blossom.gittr.space`** (that host is Pages + the operator gittr APK only). Kind `32267` `image` tags (screenshots) come from the linked forge’s repo-root **`zapstore.yaml` `images:`** (same field `zsp publish` already uses) — repo-relative paths become raw forge HTTPS. Third-party apps may also paste extra HTTPS URLs in the announce panel; official gittr (`space.gittr.app`) does not show that box (shots always come from `https://gittr.space/zapstore/*.png`). `GET /api/repo/zapstore-yaml?sourceUrl=…` fetches only those two filenames (`zapstore.yaml` / `.yml`). Without `images:`, a third-party listing still falls back to duplicating the `icon` as a single `image` tag. **Exception:** the operator’s own gittr Android APK (`space.gittr.app`) may pin there via the same pin API (direct `PUT /upload`, not the 4 MiB Pages proxy). Kind `32267` copies the NIP-34 repo topics (plus zapstore.yaml tags for official gittr); `t=android` is added when an APK is present. Official gittr also sets `icon` to the dark-plate bird PNG on gittr.space and `image` tags to the Zapstore screenshots; other apps copy their Settings logo URL when it is public https, or `icon:` / `images:` from their `zapstore.yaml`. Pin failure does not block announce. **Prefer an `.apk` when present** so Zapstore Android can list it; linux-only tarballs still appear on gittr `/apps`. **Zapstore listing is free** (no fee); if `relay.zapstore.dev` rejects a first publish, commit a `zapstore.yaml` with `repository` + owner `pubkey` for their auto-whitelist ([Zapstore publish docs](https://zapstore.dev/docs/publish)). Zapstore keeps an Android listing only when the APK is still downloadable, the kind `3063` file event is linked from the kind `30063` release, and the APK’s v2/v3 signing certificate matches a NIP-C1 kind `30509` proof for the publisher. While hashing, gittr reads that certificate (it does not keep the file) and puts `apk_certificate_hash` on kind `3063`. The same pass reads the APK manifest `versionCode` and puts `version_code` on the file and the release — Zapstore refuses an Android file that omits it. For gittr’s own APK (`space.gittr.app`, CI certificate), Publish asks the server for the certificate signature (`POST /api/repo/gittr-android-identity-proof`) and the owner signs kind `30509` in the same step. Other publishers still create that proof once with `zsp` (“Prove it’s yours”); the keystore stays on their machine, and gittr will not publish the Android listing until the proof is already on the relays. Do **not** reuse the Pages Blossom proxy (4 MiB JSON limit) for installers.
- **gittr’s own Android listing**: the website/PWA is the product; Zapstore-class stores still need a GitHub Release **APK**. Tag `v*` (official listing **`v1.0.0` and up**, no more `0.x`) builds `space.gittr.app` (WebView of gittr.space) via `.github/workflows/build-apk.yml` / `android-app/`. App id is **`space.gittr.app`** (not `space.gittr.gittr` — that would be a second listing). Root `zapstore.yaml` is the whitelist file (topics: git, nostr, bitcoin, lightning; `images` = `ui/public/zapstore/*.png`). Announce that GitHub tag from this repo’s Releases tab; the form pins the APK to `blossom.gittr.space` by default, sets `icon` to the dark-plate bird PNG (`https://gittr.space/android-chrome-512x512.png`), adds kind `32267` `image` tags for those screenshots, and uses the product about (“Decentralized and discoverable Nostr gits, apps and pages”). That line is also the GitHub repo description; **Refetch from GitHub** copies it. A leftover “Host your Git repositories…” blurb from old GitHub/30617 cache is mapped so refetch cannot restore it. Kind `32267` is replaceable by `d` — keep the same app id on republish. Other apps copy a public Settings logo or the forge `logo.*` file (relative paths like `/logo.svg` are rewritten to a raw GitHub/Codeberg/GitLab URL), and copy `images:` from their own `zapstore.yaml`. Installed APK users tap **Update app** in the user menu; that uses `GET /api/repo/gittr-android-latest` and opens the GitHub APK in the system browser.
- **Delete app announce (not the repo)**: NIP-09 kind `5` referencing the app/release/asset event ids. Separate from deleting a NIP-34 repository. **Your Apps** (`/apps/mine`, user menu) lists the signed-in author’s cards and **Remove listing** deletes one `d` (app id) — e.g. leftover `GITTR` while `space.gittr.app` stays. `/apps` honors these deletions on the **server snapshot** (not only the live fallback scrape) and only when the kind 5 author matches the app. The Code-tab **Links** row (app name) stays so the next Push still publishes it; stray `GITTR` is still dropped so it cannot sit next to `App (space.gittr.app)`. The git repo announcement stays. Blossom/GitHub APK bytes are **not** deleted (same file can still serve the live listing). Zapstore’s relay/client may take its own time (or policy) to drop listings.
- **API**: `GET /api/repo/forge-releases?sourceUrl=…` (`hash=1` to compute sha256; optional `tag=` for a specific Release, else latest). Soft empty: `no_releases` / `no_announceable_asset` (legacy `no_apk`) → **200** + `ok:false` (most repos). Hard errors: `missing_source`, `unsupported_forge`, forge upstream failures → 4xx/502. Full asset lists for the Releases tab use `GET /api/repo/forge-release-list` (no MIME gate). Optional Apps pin: `POST /api/repo/forge-release-blossom-pin` (public Blossom hosts above; `blossom.gittr.space` only for the operator gittr APK). Screenshots: `GET /api/repo/zapstore-yaml?sourceUrl=…` (optional `branch=`). Official Android ownership proof: `POST /api/repo/gittr-android-identity-proof` (certificate signature for the publisher pubkey only). Official Android updater: `GET /api/repo/gittr-android-latest` (GitHub latest `space.gittr.app` APK; used by the user-menu **Update app** item).
- **Implementation**: `ui/src/lib/nostr/nip82-software.ts`, `ui/src/lib/nostr/nip82-repo-releases.ts`, `ui/src/lib/nostr/publish-software-announce.ts`, `ui/src/lib/nostr/nip-c1-proof.ts`, `ui/src/lib/repo/gittr-android-identity-proof.ts`, `ui/src/lib/nostr/nip82-blossom-hosts.ts`, `ui/src/lib/nostr/software-catalog-snapshot.ts`, `ui/src/lib/nostr/software-catalog-zapstore-page.ts`, `ui/src/lib/repo/forge-releases.ts`, `ui/src/lib/repo/gittr-android-app.ts`, `ui/src/lib/repo/gittr-android-shell.ts`, `ui/src/lib/repo/gittr-android-latest.ts`, `ui/src/lib/repo/zapstore-yaml-media.ts`, `ui/src/lib/repo/zapstore-yaml-fetch.ts`, `ui/src/lib/repo/pin-forge-asset-to-ngit-blossom.ts`, `ui/src/lib/nostr/software-catalog-relays.ts`, `ui/src/components/ui/repo-app-announce-panel.tsx`, `ui/src/components/ui/gittr-android-update-menu.tsx`, `ui/src/app/apps/`, `ui/src/app/[entity]/[repo]/releases/`.
- **Interop snippet**: [gittr-helper-tools `nip82-software-announce`](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr-helper-tools?file=snippets/nip82-software-announce/README.md&branch=main)

### NIP-46: Remote signer (NIP-07 compatibility)

- **Purpose**: Let a **remote** device or app (Amber, Nowser, LNbits remote signer, self-hosted bunker, etc.) sign on behalf of the user. Traffic is **JSON-RPC over encrypted kind `24133`** events (NIP-04 / NIP-44). The web app can expose a **NIP-07-shaped** `window.nostr` adapter so existing `signEvent` / `nip04` / `nip44` call sites work unchanged.
- **Usage in gittr**: Login → **Pair Remote Signer** supports **`bunker://`** and **`nostrconnect://`**, QR scan, paste, and session persistence. All repo/issue/PR publishes that go through the normal signing path can use the remote signer once paired.
- **URI modes (do not confuse them)**:
  - **`bunker://`**: URI host = **remote signer’s** hex pubkey (in modern Amber, a per-connection `localKey` pubkey distinct from the user’s `userPubkey`). The client reuses a stored ephemeral keypair per `remotePubkey:secret` so re-login does not create duplicate app entries.
  - **`nostrconnect://`**: URI host = **client** pubkey for this pairing; the **signer’s** pubkey is learned only after an inbound `24133` whose decrypted `result` equals the URI `secret` challenge. Gittr stores the ephemeral client key **locally** (keyed by client pubkey), rather than placing private key material in the URI.
- **Relays & Amber per-app relay lists**: At least one relay in the URI must deliver `24133` between client and signer (`wss://relay.gittr.space` accepts kind `24133`). **Amber freezes each connected app’s relay list at pairing time** (`application.relays`): adding `wss://relay.gittr.space` in Amber’s global settings later does **not** update an already-paired app. If Amber shows `invalid: ephemeral event expired` after approving `30617` (strfry relays rejecting Amber’s reply when the phone clock drifted >60s behind UTC or old app relays drop the response), ensure automatic network time is on, add `wss://relay.gittr.space` in Amber, and mint a **fresh `bunker://` token** in Amber to pair again.
- **Implementation**: `ui/src/lib/nostr/remoteSigner.ts`, bootstrap in `ui/src/lib/nostr/NostrContext.tsx`, UI in `ui/src/app/login/page.tsx`. Full guide: [`docs/NIP46_REMOTE_SIGNER_INTEGRATION.md`](./NIP46_REMOTE_SIGNER_INTEGRATION.md). Snippets + pitfall summary for other implementers: [gittr-helper-tools `nip46-remote-signer`](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr-helper-tools?file=snippets/nip46-remote-signer/README.md&branch=main).
- **`get_public_key` prompts**: After pairing, gittr already stores the user’s hex pubkey in the remote-signer session (and in the logged-in session). Reconnect / health probes use **`connect` only** when that cached identity exists — they do **not** re-ask Amber for `get_public_key` on every Push / announce / sign. A `get_public_key` RPC is still used during **first pairing** (or if the cached pubkey is missing). Signing still asks for **`sign_event`** as usual.
- **Event kind**: **`24133`** — NIP-46 request/response envelope (not to be confused with pure in-browser NIP-07 extensions, which skip `24133` and sign locally).
- **Also supported**: Classic **NIP-07** browser extensions (Alby, nos2x, Flamingo, etc.) remain a separate code path from NIP-46 but fulfill the same “user signs events” role from the app’s perspective.

### NIP-47: Nostr Wallet Connect (NWC)

- **Purpose**: Control a **Lightning wallet** over Nostr (pay invoices, optionally read balance) without putting wallet credentials on the app server. Encrypted JSON-RPC on kinds **`23194`** (request) / **`23195`** (response).
- **Not NIP-46**: Remote signer (`bunker://` / `nostrconnect://`, kind `24133`) is for **signing identity events**. NWC (`nostr+walletconnect://`) uses a separate **`secret`** (client key for the wallet connection only). Same “RPC over relays” shape; different URI, keys, and kinds. Products like LNbits may offer both — configure them separately in gittr.
- **Relay policy (gittr vs common clients)**: Many apps only talk NWC on a **fixed relay pool** and/or **ignore `?relay=`** in the connection string, which locks out wallets that only listen on the URI’s relay. **gittr always opens a direct WebSocket to the `relay=` value(s) from the NWC URI** for `23194`/`23195` (supports **multiple** `relay=` like Alby). Those relays do **not** need to be in Settings → Relays, and we do **not** fall back to the user’s social/GRASP pool for payments. Details: `ui/NWC_IMPLEMENTATION_NOTES.md`.
- **Usage in gittr**: Settings → Account → **NWC Send** / **NWC Recv** (`gittr_nwc_send` / `gittr_nwc_recv`). Payment QR / zap flows may call `pay_invoice` client-side; balance probe uses `get_balance` when the wallet supports it. **Secret never leaves the browser** — WebSocket goes straight to the wallet’s relay. **Do not** paste NWC into Pair Remote Signer / Amber Nostr Connect (that is NIP-46 login; gittr shows a clear error).
- **URI**: `nostr+walletconnect://<wallet-pubkey>?relay=wss://…&secret=<hex>` (optional `lud16=`). Host = wallet service pubkey; sign requests with `secret`.
- **Critical**: Match response `e` tag to the request event id (NIP-47). Ignore other `23195` events.
- **Zap overlap**: NIP-57 zap **request** may be signed via NIP-07/NIP-46; **paying** the resulting BOLT11 can use NWC Send. Auth signs; wallet pays.
- **Implementation**: `ui/src/lib/payments/nwc-balance.ts`, `nwc-connection-test.ts`, `ui/src/components/ui/payment-qr.tsx`, notes in `ui/NWC_IMPLEMENTATION_NOTES.md`. Snippet for other implementers: [gittr-helper-tools `nip47-nwc`](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr-helper-tools?file=snippets/nip47-nwc/README.md&branch=main).
- **Event kinds**: **`23194`** / **`23195`**.

### NIP-57: Lightning Zaps

- **Purpose**: Lightning Network payments with zap requests (`9734`) and receipts (`9735`) on relays
- **Usage**: Owner-only **repository** zaps and the site **Donate** button prefer a real NIP-57 request when the payer has a signer and the recipient’s LNURL-pay endpoint sets `allowsNostr` and `nostrPubkey`. The kind 9734 request for a repo includes an `a` tag `30617:<owner hex>:<d tag>` (and `e` / `k` when the announcement id is known) so GitWorkshop and other clients can see the same tip. The note still says `Zap for entity/repo` so older gittr receipts keep matching. A visitor with no signer still gets a plain invoice and can pay it; the sats arrive, and other apps only see the tip when a signed request was used. The same plain invoice is the fallback when the address cannot publish receipts. **Bounties**, **split zaps**, and **pay-to-merge** keep using **LNbits** (the payer’s own wallet, so those need a sign-in).
- **Client notes**: Repo zap receive addresses come from the owner’s kind-0 `lud16`/`lnurl` (plus optional repo payment config). Stale `gittr_metadata_cache` used to skip refetch whenever *any* Lightning address was cached (hard refresh kept the old Alby address), pin old `lud16` behind a future/`Date.now()` stamp, and ignore caches that never stored `saved_at`. gittr now always live-fetches kind 0 once per session, expires caches without a timestamp, overwrites payment fields from a newer (or freshly fetched) kind 0 (`kind0-merge.ts`), lets `/api/zap/create-invoice` resolve `lud16` server-side when the client cache is empty, surfaces real API errors, and prunes the metadata cache on quota errors instead of blaming the recipient. `/api/nostr/profiles` TTL is 60s so the HTTP path cannot pin an old lud16 for half an hour.
- **Event Kind**: `9735` (KIND_ZAP) — the **Your Zaps** page merges live `9735` events from the user’s relay set (filters `#p` / `#P` per NIP-57) with the local `gittr_zaps` ledger and drops duplicate **pending** rows when a matching receipt arrives.
- **Repo header “Zaps” badge**: subscribes to `9735` with `#a` = `30617:<owner>:<repo>` and `#p` = repo owner. A receipt counts when its `a` tag is that repository (including tips sent from other clients) or, for older gittr tips, when the embedded note is `Zap for entity/repo`. The Code tab lists each sender. The profile page lists zaps in (`#p`) and out (`#P`) for that pubkey in a short scrolling panel (`max-h-36`, about four rows) so repositories stay near the activity graph. Merges with the local `gittr_zaps` ledger and drops a duplicate pending row when a receipt matches.

### NIP-51: Lists

- **Purpose**: Standard user list events (NIP-51 “standard lists”)
- **Usage**: **Watch** on a repo (with NIP-07): publishes your followed-Git-repositories list so other clients can read it from relays. gittr also publishes the operator **mute list** as kind `10000` (`d=""`) so Pages and other clients can see which publisher pubkeys gittr hides. Adding a pubkey to the server blocklist is not enough: republish that mute list from the current platform key. See [GITTR_PAGES_CURATION.md](GITTR_PAGES_CURATION.md).
- **Event Kind**: `10018` (KIND_GIT_REPOSITORIES_LIST) — _Git repositories list_ (not kind `3000` bookmark lists). Kind `10000` is the mute list.
- **Tags**:
  - `a[]` only: each value is a **repository address** `30617:<64-hex-owner-pubkey>:<repositoryName>` (same shape as elsewhere in NIP-34 interop). There is no per-repo “patch” event: **each publish carries the full current set** of `a` tags; relays treat the latest `10018` from your pubkey as the replaceable list. That is spec behavior, not data loss — you are **replacing the list document** with old entries **plus** adds/removes computed in the client.
- **gittr UI behavior** (`ui/src/app/[entity]/[repo]/layout-client.tsx`): reads `gittr_watched_repos` from `localStorage`, computes `nextWatched` (either `[...watched, repoId]` or `watched` minus this repo), maps each watched `entity/repo` to a `30617:…` address using `gittr_repos` cache where possible, then publishes **one** signed `10018` whose `a` tags are that full set (current repo is always included on follow via `repoAddress` when hex owner is known). **Caveat:** if a watched repo’s owner cannot be resolved to hex from the local repo cache, that row may be omitted from the **published** list while still remaining in `gittr_watched_repos` until cache improves.
- **Star vs Watch**: **Star** publishes **NIP-25 kind 7** on the repo’s **30617** event (`ui/src/lib/nostr/repo-stars.ts`, repo header). The id is resolved with **`resolveLiveRepoAnnouncement`** (profile-repos + live overlay) — the same announcement identity as file fetch, Public/Private, Refetch, and new Issue/PR. Do not treat “files loaded from GRASP” as unpublished. Header lookup must not restart on every file-fetch persist (Star stays labeled **Star**, not “Looking up…”). **Watch** publishes **NIP-51 kind 10018** (`a` tag `30617:owner:d`, not the event id). `gittr_starred_repos` is a local cache for the Stars page before relays echo.
- **Interop snippet**: [gittr-helper-tools `nip25-stars-nip51-following`](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr-helper-tools?file=snippets/nip25-stars-nip51-following/README.md&branch=main)
- **Parsing helpers**: `createGitRepositoriesListEvent` / `parseGitRepositoriesListEvent` in `ui/src/lib/nostr/events.ts`.

### Draft NIP-1B: Network abuse reports

- **Purpose**: A server tells other operators which network addresses probed it, so they can look the same network up. Draft: [nips#2548](https://github.com/nostr-protocol/nips/pull/2548).
- **Event Kind**: `31984` (addressable). The gittr relay (`wss://relay.gittr.space`) signs one event per UTC day and label when root blocks an IP. The event lists the address (`s` tag, searchable by /24 or /64) and a standard label. It does not say the address was blocked. People hidden on Pages and the website stay on the kind `10000` mute list — that list is pubkeys, not IP addresses.
- **Interop snippet**: [gittr-helper-tools `nip1b-network-abuse`](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr-helper-tools?file=snippets/nip1b-network-abuse/README.md&branch=main)

### NIP-32: Labeling

- **Purpose**: Post-hoc labeling and metadata overlays
- **Usage**: Overlay labels and subject-like metadata updates for issue/PR workflows
- **Event Kind**: `1985` (KIND_LABEL_OVERLAY)
- **Tags**:
  - `a`/`e`: Target event reference
  - `L`: Label namespace
  - `l[]`: Label values within namespace

### NIP-96: Blossom (File Storage)

- **Purpose**: Large file storage for Nostr events
- **Usage**: Git pack files, large binaries
- **Endpoint**: `/nip96/` API

### NIP-C0: Code Snippets

- **Purpose**: Share code snippets on Nostr
- **Usage**: Code snippet sharing from repositories
- **Event Kind**: `1337` (KIND_CODE_SNIPPET)
- **Tags**:
  - `l`: Language (lowercase, e.g., "javascript")
  - `extension`: File extension (without dot, e.g., "js")
  - `name`: Filename
  - `description`: Description
  - `runtime`: Runtime environment (e.g., "node v22.23.4")
  - `license[]`: License(s) (SPDX identifiers, can be multiple)
  - `dep[]`: Dependencies (can be multiple)
  - `repo`: Repository reference (URL or NIP-34 format: "30617:<pubkey>:<d tag>")
- **Content**: The actual code (string)

## Custom Event Kinds

### Kind 50: Repository Permissions

- **Purpose**: Git repository access control
- **Usage**: Managing read/write permissions for repositories
- **Tags**: `repo` (owner pubkey, repo name), `p` (target pubkey), permission level

### Kind 51: Repository Announcements (Legacy)

- **Purpose**: Repository metadata and announcements
- **Usage**: Legacy format, read-only support for backwards compatibility
- **Replaced by**: Kind 30617 (NIP-34)

### Kind 52: SSH Keys

- **Purpose**: Git authentication via SSH (gittr / git-nostr-bridge)
- **Usage**: Storing SSH public keys for Git operations on `git.gittr.space`
- **Content**: SSH public key in format: `<key-type> <base64-key> [comment…]`
- **Not related to**: GitHub OAuth on the SSH Keys settings page (that is for GitHub API/import only)

### Kind 10011: External Identities (NIP-39)

- **Purpose**: Link a Nostr profile to GitHub, X/Twitter, Mastodon, Telegram, etc.
- **Tags**: `i` — `["i", "platform:identity", "<proof>"]` (proof optional but recommended)
- **Replaceable**: one latest kind **10011** per pubkey
- **Dual-layer with kind 0 (important)**:
  - Kind **0** = profile card (`name`, `display_name`, and camelCase `displayName` some clients write; gittr reads all three before falling back to npub). Text fields such as `nip05`, `picture`, and `lud16` are kept only when they are strings. A number, boolean, array, or object in `nip05` used to crash `/apps` (`nip05.trim is not a function`); those values are dropped when the event is read and again when `gittr_metadata_cache` is loaded. The profile header uses the same `display_name` → `name` order as cards/header. Kind-0 **picture** is the avatar. gittr shows three shapes: a normal `https://` URL (nostr.build, etc.), a Blossom SHA-256 blob (retries `blossom.primal.net` / `blossom.dreamith.to` / `image.nostr.build` when the published host 502s), or an inline `data:image/…` SVG/PNG baked into the event. Kind **10011** is not a second avatar. Repo chrome is separate: NIP-34 `image` / logo file / bridge `/api/og/repo-image`, then the owner’s kind-0 picture, then `/logo.svg`.
  - Kind **10011** = external identity claims only
  - gittr **always reads and merges both**. A 10011 event must never wipe or block kind-0 name/avatar.
  - Legacy clients that put `i` on kind **0** are still read; claims are **unioned** with 10011 (same `platform:identity` prefers 10011 / proof).
- **Writes (Settings → Profile)**: save publishes **kind 0** (metadata) **and** **kind 10011** (identities) together — not one instead of the other.
- **UI**: Settings → Profile → Verified Identities; GitHub OAuth on Settings → SSH Keys can prefill a github claim before you save Profile

### Projects / Kanban (draft NIP-100, kinds 30301 / 30302)

- **gittr ToDo tab** (`/{entity}/{repo}/projects`): Kanban and Roadmap for one repo. **Push sends the board to Nostr** as kind **30301** (board) and **30302** (cards), the draft in [nips#1665](https://github.com/nostr-protocol/nips/pull/1665) (same text as Kanbanstr’s `NIP-100.md`). The board’s `a` tag is the repo announcement `30617:<owner>:<repo>`. Card `s` is the column **id** (`todo`, `in_progress`, `done`), not the column title. A personal board with no repo `a` tag is out of this tab.
- **Issues and pull requests** stay kinds **1621** / **1618**. On the board they are tracker cards (`k` + `e`) when the ticket is a Nostr event id. A GitHub `issue-N` / `pr-N` is a normal card with an `issue` or `pr` tag. Closed or merged status (1631/1632, or a cached closed/merged row) moves the card to Done. A newer open status moves it out of Done only — In Progress stays while the ticket is open. Dragging a card does not close the ticket.
- **Forge import is one-way.** GitHub Projects V2 still fills the tab. After that, edits stay on gittr and Push publishes them to Nostr. GitHub, GitLab, Codeberg, and Gitea are not written back. A later GitHub refresh appends new items and does not reset cards on a board that was already pushed. GitLab, Codeberg, and Gitea have no project import; create a board here and push it to Nostr.
- **This browser** keeps `gittr_projects__*` as a cache, including unpublished edits. Relay copies fill in when they are newer and the board is not dirty.
- **Not used:** GitPlaza list kinds 37733/37734 ([nips#1804](https://github.com/nostr-protocol/nips/pull/1804)) and Headway’s provisional 30619/30620 (those numbers are already used by other apps).
- **Relay:** `relay.gittr.space` (Pyramid) must allow kinds **30301** and **30302** in both the allowed list and `open_kinds_spec`, plus kind **5** when a board or card is deleted. **Blossom does not store these events.** Card text is on the Nostr event. Blossom is only for file bytes (Pages, images).
- **Helper write-up**: `gittr-helper-tools/snippets/todos-discussions-kanban/`.

### Kind 30617 clone URLs (`git.gittr.space`)

- **Announce / other clients (NIP-34):** HTTPS `clone` tags use **`/<npub>/<repo>.git`** — same shape as ngit GRASP.
- **On disk (gittr-git-bridge):** bare repos live under **`/<hex-pubkey>/`**. The bridge creates **`npub → hex` symlinks** so npub HTTPS works. Missing symlink → 404 (not “spec wants hex”).
- **SSH:** `git@git.gittr.space:<hex|/npub>/repo.git` (ssh helper resolves npub → hex).
- UI “Copy Nostr backup” prefers GitHub/GitLab/Codeberg when present, else the announced HTTPS clone.

### Kind 1337: Code Snippets (NIP-C0)

- **Purpose**: Share code snippets
- **Usage**: Standalone code sharing, discoverable across Nostr network
- **See**: NIP-C0 section above

### Kind 30617: Repository Metadata (NIP-34)

- **Purpose**: Repository announcements (primary method)
- **Usage**: Repository metadata, discovery, announcements
- **Tags**:
  - `d`: Repository identifier (required)
  - `name`: Human-readable project name
  - `description`: Repository description
  - `clone[]`: Git server URLs for **this** Nostr-git host (HTTPS GRASP/`git.gittr.space`, other HTTPS git remotes, `nostr://…`, or Iris **`htree://npub…/repo`**). Native gittr repos omit `source` and list gittr/GRASP here. After a gittr Push that already lists a GRASP clone, the foreign forge (GitHub/…) is **not** duplicated in `clone` (avoids “commit not found” on other clients) — it goes in `source` instead. gittr **reads** any HTTPS `clone` tag for trees/blobs (including self-hosted hosts); it does **not** copy `git.gittr.space` onto `source`. **`htree://` is not HTTPS git** — do not rewrite it to `https://htree://…` or persist it as `sourceUrl`.
  - `source` (gittr / common clients): Upstream foreign forge URL (e.g. `https://github.com/org/repo`, GitLab, Codeberg, Gitea, …). Drives **Source** in the sidebar and **Refetch from GitHub/GitLab/…**. After Push, the forge URL stays on `source` (not duplicated in `clone` when a GRASP clone exists). **`forkedFrom` is not a copy of `source`.** It is only a real fork parent: GitHub `parent.html_url` when GitHub marks the repo as a fork, or a gittr pointer (`/npub1…/repo`) from the Fork button. Importing your own GitHub original must emit `source` only. **Every Push and Settings Save must re-emit `source`** when known locally or recoverable from a prior 30617 — otherwise a GRASP-only re-push permanently forgets the import. Pure Nostr-native repos omit this; Refresh then reloads from gittr/GRASP clones. Code-tab hydrate scans `source`, `forkedFrom`, `clone`, `web`, and `link` (see `extractGithubUrlFromEventTags`). **Reverse lookup** (forge URL → npub for DMs when the forge is unreachable): exact normalized `host/path` via MCP `findReposBySource` / `GET /api/nostr/repos-by-github?source=` — not fuzzy `d`/name match.
  - `relay[]` / `relays[]`: Nostr relay URLs
  - `t[]`: Topics/tags
  - `p[]`: Contributors (with weights)
  - `maintainers[]`: Maintainer pubkeys (used for access control)
  - `r` + `euc`: Earliest unique commit (NIP-34) — **not** the GitHub URL
  - `image`: Logo URL
  - `web[]`: Project website / docs browse links (e.g. homepage, Iris `https://git.iris.to/#/npub…/repo` — shown as **Iris Git**). Forge client mirrors such as `https://gitworkshop.dev/npub…/<grasp-host>/repo` are **not** treated as Documentation in the gittr sidebar. Not a clone URL; logos belong on `image`, not `web`.
  - `default_branch`: Default branch name
  - `branch[]`: Branch names and commits
  - `release[]`: Release tags and metadata
  - `link[]`: Repository links (docs, social media, etc.) — preferred over bare `web` when typed metadata / labels matter
  - `push_cost_sats` (optional, **gittr / git-nostr-bridge extension**): Integer sats charged per push when the bridge enforces a paywall. **Not** part of the core NIP-34 text; we reuse kind **30617** so the amount is owner-attested on the same replaceable repo announcement other clients already follow. The bridge copies this tag into `RepositoryPushPolicy` for `/api/nostr/repo/push` and SSH enforcement; purely local UI state alone cannot secure server-side push.
  - `public-read` / `public-write` (optional, **gittr extension**): `["public-read","false"]` marks a repo private (code/clone/API/SSH reads restricted to owner + `maintainers` / `RepositoryPermission`). Default when omitted: public read, owner-only write. The kind **30617** announcement itself remains a public relay event — name and description stay discoverable; only file access is gated.
- **Privacy**: Core NIP-34 has no visibility field. gittr adds `public-read` / `public-write` tags on kind **30617** and enforces them in **git-nostr-bridge** (SQLite `Repository.PublicRead` / `PublicWrite`), **git-nostr-ssh** (`git-upload-pack` / `git-receive-pack`), and **HTTPS git** on `git.gittr.space` (nginx `auth_request` → `/api/git/http-auth`). The web UI/API uses the same ACL via `assertRepoReadAccess`. Listings (Explore, My Repositories, profile `/api/nostr/profile-repos`) **must parse** those tags — treating privacy as localStorage-only was a bug (private flipped back to public after “clear local data”). Repo **Settings** hydrates Public/Private from the latest kind **30617** (same as the Private badge) and blocks Save until visibility is confirmed, so editing Description alone cannot republish a default Public over a private repo. Every Push path (nsec and NIP-07/Amber) must re-emit the tags so a later push does not wipe Settings → Private. **Settings Save publishes 30617 only** — it must not mark the repo as needing a file Push (`hasUnpushedEdits`); a follow-up Push with a thinned local file index used to force-wipe bridge folders (see `docs/BRIDGE_PUSH_DEBUGGING.md`). Private repos are hidden from Explore/profile for strangers; direct URL shows a **Private** badge and lock screen. SSH keys and Nostr-signed HTTP headers use the same pubkey-based ACL — add a maintainer's **npub** in Repository Settings → Contributors for access.
- **Soft-delete (gittr)**: Settings → Delete does **not** rely on localStorage alone. If the repo was published, gittr republishes the same replaceable kind **30617** (`d` = repo name) with `["deleted","true"]` / `["status","deleted"]` and content JSON `{"deleted":true,...}`, plus a NIP-09 kind **5** with an `a` tag `30617:<owner-hex>:<repo>`. Explore, My Repositories, home recent repos, profile-repos, entity pages, and sitemaps **must** honor those markers — otherwise a tombstone looks like a “new” push (newer `created_at`) and resurfaces after clearing `gittr_deleted_repos`. **profile-repos liveness is the latest 30617 only** (parser: `ui/src/lib/nostr/profile-repos-merge.ts`): leftover kind **30618** must not list a repo (and must not resurrect a delete). My Repos heal only prompts when a **live 30617 is newer than** the local hide `deletedAt` — not because the name is still in a stale live list. Direct repo URLs use the **same** latest-30617 hydrate already used for Public/Private: when markers win, the Code page shows **“This repository was deleted”** (not a private wall / empty tree). There is **no** extra “checking status” preflight on every load. Kind **5** is best-effort for other clients; gittr UI does not require a kind-5 subscription on the repo page. Parser: `ui/src/lib/nostr/repo-deleted.ts`.
- **Related announces on delete**: the same Settings delete also best-effort NIP-09-deletes **Nostr Pages** (kind **35128** for the repo’s pages `d` tag) and **app announces** (kinds **32267** / **30063** / **3063** linked via `a`=`30617:…` or suggested app id). Helper: `ui/src/lib/nostr/delete-repo-related-nostr.ts`.

### Kind 3: Contact list / follows (NIP-02)

- **Replaceable**: publishing a new kind **3** replaces the previous list for that pubkey.
- **gittr Follow safety**: never publish when the current list could not be loaded (`uncertainEmpty`). Always **union all kind-3 events** seen during the fetch (not newest-only) + localStorage backup + sessionStorage + in-memory before signing — a tiny newer wipe on one relay must not discard a larger older list. Follows are **serialized** (one publish at a time) and wait for relay confirmation. Refuse publishes that would shrink a large known list (`wouldWipeFollowList`). Backup/`rememberContactList` never shrinks from a smaller fetch. Helpers: `ui/src/lib/nostr/contact-list.ts`. Standalone restore (outside gittr UI): `/home/…/restore-nostr-follows/`.
- **WoT badge**: TrustBadge / `useWoTDistance` must use the **same** backup + multi-event kind-3 fetch (not `limit: 1` overwrite). `rememberContactList` fires `gittr:contact-list-changed` so a successful Follow immediately flips the badge to **In your network** without waiting on the WoT oracle. Full write-up: [`docs/WOT.md`](WOT.md). Integrator snippet: [wot-trust-badges](https://github.com/arbadacarbaYK/gittr-helper-tools/tree/main/snippets/wot-trust-badges).
- **Public profile counts**: `/{npub}` shows **Following** (this pubkey’s kind 3) and **Followers** (authors of kind 3 with `#p` = this pubkey, newest list per author). Visible logged out for legitimacy / WoT context. Kind-3 parsing tolerates non-compliant `p` tags/content that contain `npub1...` instead of hex pubkeys. Many contact lists never appear on NIP-01 websocket relays gittr scrapes (including the author’s NIP-65 list) — Following then falls back to Primal’s HTTP cache `POST ["contact_list", {pubkey}]` via `GET /api/nostr/contact-list`. Hook: `useProfileFollowCounts`. Follower ingest **throttles** recounts (~280ms) and **pauses** on chrome leave so header Apps is not starved while counts still show `…`.
- **Profile Pages & Apps**: After Repositories, `/{npub}` also shows that person’s **gittr Pages** (gateway status sites) and **NIP-82 Apps** (software catalog), filtered to their pubkey. Cards use the same chrome as `/pages` and `/apps` (`GittrPageDirectoryCard` / `SoftwareAppDirectoryCard`) — Globe / Package tile when there is no live icon, not a letter. The author-scoped catalog still fetches `#p` republications (Zapstore often lists the developer in `p`), then **collapses to one card per package id**, preferring the owner’s own kind `32267` over a third-party copy (and borrowing a live icon from the group when the owner’s `icon` was a dead `cdn.zap.store` URL). Dead `cdn.zap.store` icon URLs are dropped at parse (that host no longer resolves); a NIP-82 `image` tag is used when `icon` is missing. Component: `ui/src/components/profile/ProfilePagesAppsSections.tsx`. Helper: `preferOwnerSoftwareApps`.

### Kind 30618: Repository State (NIP-34)

- **Purpose**: Repository state announcements (required for ngit clients)
- **Usage**: Tracks branches, tags, and commit SHAs for repository state
- **Tags**:
  - `d`: Repository identifier (matches kind 30617)
  - `refs/heads/<branch>`: Branch name and latest commit SHA
  - `refs/tags/<tag>`: Tag name and commit SHA
  - `HEAD`: Default branch reference (e.g., "ref: refs/heads/main")
- **Content**: Empty (state is in tags)
- **Required for**: Full NIP-34 compliance and recognition by ngit clients (e.g., other Nostr git clients)

### Kind 1621: Issues (NIP-34)

- **Purpose**: Issue tracking
- **Usage**: Repository issues with bounties. **Not** used for CVE/OSV dependency notices — those are opt-in private DMs (relays have no owner-only issue kind).
- **Tags**:
  - `a`: Repository reference (`30617:<owner-pubkey>:<repo-id>`) - REQUIRED
  - `r`: Earliest unique commit ID - REQUIRED
  - `p`: Repository owner - REQUIRED
  - `subject`: Issue title - REQUIRED
  - `t[]`: Labels (optional)
  - `p[]`: Assignees (optional, custom extension)
- **Content**: Markdown description text (not JSON)
- **Shareable URL**: `/issues/<64-char event id>` for Nostr issues. GitHub/Gitea/GitLab imports use the **forge number** (`/issues/12` is origin issue #12). The two kinds stay **separate rows** — a local `#12` on a Nostr ticket is not GitHub #12. Close/merge a forge import **on the origin**; gittr will not close GitHub for you. Nostr-only issues close here and publish kind **1632**.
- **Interop requirement**: If local cache is missing `r`, derive it from git root commit history (earliest unique commit) before publishing.

### Kind 1618: Pull Requests (NIP-34)

- **Purpose**: Code review and merging
- **Usage**: Pull request workflow
- **Tags**:
  - `a`: Repository reference (`30617:<owner-pubkey>:<repo-id>`) - REQUIRED
  - `r`: Earliest unique commit ID - REQUIRED
  - `p`: Repository owner - REQUIRED
  - `subject`: PR title - REQUIRED
  - `c`: Current commit ID (tip of PR branch) - REQUIRED
  - `clone[]`: Git clone URLs - REQUIRED (at least one)
  - `branch-name`: Branch name (optional)
  - `merge-base`: Most recent common ancestor (optional)
  - `t[]`: Labels (optional)
- **Content**: Markdown description (title lives in `subject`). The change set is git, not JSON in the event — same as ngit / gitworkshop: `clone` + `c` (+ `merge-base` / `refs/nostr/<id>`). gittr’s PR page fetches that range (`GET /api/git/diff`). GitHub `pr-N` rows use `/repos/.../pulls/{n}/files`. Shareable URL is `/pulls/<64-char event id>` on Nostr, or `/pulls/<forge-number>` for GitHub imports (that number is the GitHub PR, not a recency-sorted list index).
- **Interop requirement**: If local cache is missing `r`, derive it from git root commit history (earliest unique commit) before publishing.

### Kind 1619: Pull Request Updates (NIP-34)

- **Purpose**: Update PR when new commits are pushed
- **Usage**: Published when PR branch is updated with new commits
- **Tags**:
  - `a`: Repository reference (`30617:<owner-pubkey>:<repo-id>`) - REQUIRED
  - `r`: Earliest unique commit ID - REQUIRED
  - `p`: Repository owner - REQUIRED
  - `E`: PR event ID (NIP-22) - REQUIRED
  - `P`: PR author (NIP-22) - REQUIRED
  - `c`: Updated commit ID (tip of PR branch) - REQUIRED
  - `clone[]`: Git clone URLs - REQUIRED
  - `merge-base`: Most recent common ancestor (optional)
- **Content**: Empty (all data in tags)

### Kind 1624: Cover Notes (Experimental)

- **Purpose**: Optional "cover note"/summary primitive used by some ngit ecosystem workflows
- **Usage**: Feature-flagged only; never required for core PR/issue interoperability
- **Status**: Experimental/non-canonical

### Kinds 1630-1633: Status Events (NIP-34)

- **Purpose**: Track status of issues, PRs, and patches
- **Usage**: Separate events for status changes (not tags in main event)
- **Tags**:
  - `e`: Root event ID (issue/PR/patch) with marker "root" - REQUIRED
  - `p`: Repository owner - REQUIRED
  - `p`: Root event author - REQUIRED
  - `a`: Repository reference (optional, for filter efficiency)
  - `r`: Earliest unique commit (optional, for filter efficiency)
  - `k`: Optional **gittr extension** with the root event kind (`1618` PR / `1621` issue / `1617` patch). Core NIP-34 does **not** require this tag. gittr **publishes** it on new status events for filter efficiency, but **must not require** `#k` when reading — older merges omit `k`, and requiring it made merged PRs look **OPEN** again after localStorage clear / another browser.
  - For kind 1631 (Applied/Merged): `e` (accepted revision), `q[]` (applied patch IDs), `merge-commit`, `applied-as-commits[]`
- **Content**: Optional markdown text
- **Kinds**:
  - **1630**: Open
  - **1631**: Applied/Merged (for PRs/patches) or Resolved (for issues)
  - **1632**: Closed
  - **1633**: Draft
- **Client rehydrate**: Status subscriptions for a known PR/issue list filter by `#e` (root ids) only. On kind **1631**, PRs set `status: merged` and `mergedBy` from the status event pubkey; **issues** set `status: closed` (Resolved). gittr’s web Close on a **Nostr** issue now publishes kind **1632** the same way. Forge-imported `issue-N` / `pr-N` rows are not closed from gittr. Kind **1621** body replay must not overwrite a closed row back to open.

### Kind 10317: User GRASP List (NIP-34)

- **Purpose**: List of GRASP servers the user generally wishes to use for NIP-34 related activity
- **Usage**: Similar in function to NIP-65 relay list and NIP-B7 blossom list
- **Tags**:
  - `g[]`: GRASP service websocket URLs (wss://) in order of preference - zero or more
- **Content**: Empty per NIP-34 spec

### Kind 10018: Git Repositories List (NIP-51)

- **Purpose**: User follow list of NIP-34 repositories
- **Usage**: Repo layout **Watch** / **Unwatch** (with NIP-07) publishes this list so follows are visible on the network; also synced when reading the user’s list from relays. (Related: NIP-51 **kind 10017** is _Git authors_ follow lists — different from repos.)
- **Replaceable semantics (not “spam every click”)**: Under [NIP-51](https://github.com/nostr-protocol/nips/blob/master/51.md), standard lists like `10018` are **normal replaceable events** — you publish **one event whose tags are the whole current list** each time it changes. There is no Nostr message that means “add only this `a` tag”; relays/clients keep **one** logical list per user (newer `created_at` wins). That is intentional, not a missing incremental API.
- **Tags**:
  - `a[]`: Repository addresses (`30617:<owner-pubkey>:<repo-id>`)
- **Content**: Empty

### Kind 30078: Notification prefs (NIP-78 app data)

- **Purpose**: Bot- and server-readable notification preferences (multi-browser sync). Telegram User ID is **not** stored here — only on the instance via `/api/notifications/consent`.
- **Usage**: Settings → Notifications → Save publishes this replaceable event. `sendNotification` delivers via `/api/notifications/deliver` using the **recipient’s** consent, not the actor’s localStorage. CVE bot treats `events.security_cve === true` as opt-in (confirmed OSV CVE **private DMs** **and** Spoiler Alert RSS early-warning DMs; never public kind 1621; Dependencies tab stays OSV-only).
- **Tags**:
  - `d`: `gittr/notifications` (canonical). Legacy: `gittr/security-cve` (still hydrated).
- **Content** (JSON): `{ "v": 1, "channels": { "nostr": bool, "telegram": bool }, "events": { "pr_opened": bool, "security_cve": bool, ... } }`
- **Code**: `ui/src/lib/notifications/notification-prefs-event.ts`
- **Relay**: include `30078` in Pyramid `open_kinds_spec` (see pyramid `FORGE.md`) so anyone can publish prefs to `wss://relay.gittr.space`.

### Kind 1985: Label Overlay (NIP-32)

- **Purpose**: Attach labels and mutable metadata overlays to existing events
- **Usage**: Post-creation labels and subject-style overlays for issues/PRs
- **Tags**:
  - `a` and/or `e`: Target references
  - `L`: Namespace
  - `l[]`: Label values
- **Content**: Empty

### Kind 30023: Long-form Content (NIP-23) — Repository discussion topics

- **Purpose**: Long-form text (articles, blog posts). Used by gittr for **repo discussion board topics** so any NIP-23 client can read them.
- **Usage**: One event per discussion topic; replies use NIP-22 kind 1111 (per NIP-23).
- **Tags**:
  - `d`: Replaceable identifier (required)
  - `title`: Topic title
  - `summary`: Short summary (optional)
  - `published_at`: Unix timestamp (string)
  - `t`: Topic/category (NIP-23 hashtag)
  - `repo`: Repository scope — gittr writes both `npub…/repo` and `hex/repo` so a URL entity change after restart still matches
  - `a` / `p`: optional NIP-34 pointer `30617:<owner-hex>:<repo>` when the owner pubkey is known
  - `status`: `open` or `closed` (gittr extension)
  - `category`: Category label (gittr extension)
- **Content**: Markdown body (discussion description)
- **Local cache**: gittr also stores a copy in this browser (`gittr_discussions__*`). List refetch writes that cache so a restart still shows rows. On Nostr-only repos a **Nostr / This browser** switch picks which copy to show when they differ. Forge-backed repos hide Nostr threads and show GitHub Discussions read-only instead. A `QuotaExceededError` is **origin localStorage**, not a relay quota. If origin `localStorage` is full, publish still succeeds and the detail page hydrates by **event id**. Retrying the form reuses the same `d` tag so NIP-23 replaceable events collapse instead of duplicating. Owner **Delete** publishes NIP-09 kind **5** (`e` + optional `a` = `30023:pubkey:d`) and hides the row locally.

### Kind 9806: Bounties

- **Purpose**: Lightning bounties for issues (NIP-34 companion profile; see [nips#2414](https://github.com/nostr-protocol/nips/issues/2414))
- **Usage**: Issue bounties with host LNURL-withdraw (LNbits today)
- **Tags**: `e` (issue event id + marker `issue`), `repo` (entity, name), `status`, `p` (`creator`, optional `claimed_by`)
- **Content (JSON)**: `amount`, `withdrawId`, `lnurl`, `withdrawUrl`, optional legacy `invoice` / `paymentHash`, timestamps — **not** tag values
- **Production happy path**: offer publishes `paid` → merge publishes `released` (+ `claimed_by`); claimer redeems withdraw URL. `pending` used mainly on cancel. `claimed` optional / not required. Bounty-hunt UI is still localStorage-only.

### Kind 1111: Comments (NIP-22)

- **Purpose**: Comments on issues, PRs, patches, and **discussion topics** (NIP-23 kind 30023)
- **Usage**: Issue comments and **PR comments** (gittr PR detail subscribes to kind **1111** with `#E` / `#e` = the kind **1618** id). Replies on discussion topics (root event = 30023, K=30023)
- **Tags**:
  - `E`: Root event ID - REQUIRED (uppercase E per NIP-22)
  - `K`: Root event kind - REQUIRED (e.g. 1621 issue, 1618 PR, 30023 discussion)
  - `P`: Root event author pubkey - REQUIRED when available
  - `e`: Parent event ID - REQUIRED (lowercase for parent scope)
  - `k`: Parent event kind - REQUIRED
  - `p`: Parent event author pubkey - REQUIRED when available
  - `repo`: Repository context (custom extension). Owner may be **npub or hex** — gittr matches both. Missing `repo` is still shown when `E`/`e` points at this issue/PR.

## Relay Configuration

For relays to support gittr.space, they must allow these event kinds:

```toml
# nostr-rs-relay config.toml
[relay]
allowed_kinds = [0, 1, 5, 7, 50, 51, 52, 1337, 1111, 1617, 1618, 1619, 1621, 1624, 1630, 1631, 1632, 1633, 1985, 10018, 10317, 30023, 30078, 30301, 30302, 30617, 30618, 9735, 9806]
```

```yaml
# strfry config
relay:
  eventKinds:
    allow:
      [
        0,
        1,
        7,
        50,
        51,
        52,
        1337,
        1111,
        1617,
        1618,
        1619,
        1621,
        1624,
        1630,
        1631,
        1632,
        1633,
        1985,
        10018,
        10317,
        30301,
        30302,
        30617,
        30618,
        9735,
        9806,
      ]
```

## Summary Table

| Kind  | NIP          | Name                   | Purpose                                       |
| ----- | ------------ | ---------------------- | --------------------------------------------- |
| 0     | NIP-01       | Metadata               | User profiles                                 |
| 1     | NIP-01       | Notes                  | Legacy comments (backward compatibility only) |
| 7     | NIP-25       | Reactions              | Stars, likes                                  |
| 50    | Custom       | Repository Permissions | Git access control                            |
| 51    | Custom       | Repository (Legacy)    | Repository announcements (read-only)          |
| 52    | Custom       | SSH Keys               | Git authentication (gittr bridge)             |
| 10011 | NIP-39       | External identities    | `i` tags (GitHub, etc.); prefer over kind 0   |
| 1111  | NIP-22       | Comments               | Issue/PR/patch/discussion comments            |
| 30023 | NIP-23       | Long-form              | Repo discussion topics (replies = 1111)       |
| 1337  | NIP-C0       | Code Snippets          | Code snippet sharing                          |
| 1617  | NIP-34       | Patches                | Patch-based code contributions                |
| 1618  | NIP-34       | Pull Requests          | Pull request announcements                    |
| 1619  | NIP-34       | PR Updates             | PR branch updates (new commits)               |
| 1621  | NIP-34       | Issues                 | Issue tracking                                |
| 1624  | Experimental | Cover Notes            | Optional cover notes for PR/issue summaries   |
| 1630  | NIP-34       | Status: Open           | Issue/PR opened                               |
| 1631  | NIP-34       | Status: Applied/Merged | PR merged or issue resolved                   |
| 1632  | NIP-34       | Status: Closed         | Issue/PR closed                               |
| 1633  | NIP-34       | Status: Draft          | Issue/PR/patch set to draft                   |
| 1985  | NIP-32       | Label Overlay          | Post-hoc labels and metadata overlays         |
| 10000 | NIP-51       | Mute List              | Operator Pages/publisher mute list            |
| 10018 | NIP-51       | Git Repositories List  | Followed repositories list                    |
| 10317 | NIP-34       | User GRASP List        | Preferred GRASP servers for NIP-34 activity   |
| 30078 | NIP-78       | Notification prefs     | `d=gittr/notifications` channels+events       |
| 30301 | draft 1665   | Kanban board           | Repo or personal board                        |
| 30302 | draft 1665   | Kanban card            | Card or tracker for an issue/PR               |
| 30617 | NIP-34       | Repository Metadata    | Repository announcements (primary)            |
| 30618 | NIP-34       | Repository State       | Repository state (required for ngit clients)  |
| 9735  | NIP-57       | Zaps                   | Lightning payments                            |
| 9806  | Custom       | Bounties               | Issue bounties                                |

## References

- [Nostr NIPs Repository](https://github.com/nostr-protocol/nips)
- [NIP-C0 Specification](https://github.com/nostr-protocol/nips/blob/master/C0.md)
- [NIP-34 Specification](https://github.com/nostr-protocol/nips/blob/master/34.md)
- [GRASP Protocol](https://ngit.dev/grasp/)
