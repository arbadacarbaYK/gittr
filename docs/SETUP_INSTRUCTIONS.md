# Production setup

Install gittr (Next.js UI + API) and **git-nostr-bridge** on a Linux server. Paths like `/opt/gittr` and hostnames like `gittr.space` are examples—use your own.

**Deploy path name:** Some servers still use `/opt/ngit` as the checkout directory from early layout. That tree is **this gittr repo** (Next.js under `ui/`, bridge under `ui/gitnostr/`)—not the separate **[ngit](https://ngit.dev)** project. Scripts or docs that say `cd /opt/ngit` mean your gittr install path.

**Do not commit** real IPs, SSH keys, OAuth secrets, or LNbits keys. Use `ui/.env.example` and private deploy scripts.

**Other docs (read when needed, not duplicated here):** full index [docs/README.md](README.md).

| Topic | Doc |
|--------|-----|
| Bridge only / security warnings | [GIT_NOSTR_BRIDGE_SETUP.md](GIT_NOSTR_BRIDGE_SETUP.md) |
| `git clone` / `git push` over SSH | [SSH_GIT_GUIDE.md](SSH_GIT_GUIDE.md) |
| Env reference, checklist, maintenance | [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) |
| File fetch / bridge 404 / empty tree | [FILE_FETCHING_INSIGHTS.md](FILE_FETCHING_INSIGHTS.md) |
| GitHub OAuth | [ui/GITHUB_OAUTH_SETUP.md](../ui/GITHUB_OAUTH_SETUP.md) |
| Pages gateway + wildcard DNS/TLS | [infra/nsite-gateway/README.md](../infra/nsite-gateway/README.md) |
| SEO / sitemap | [SEO.md](SEO.md) |
| Markdown XSS / rehype-sanitize / gemoji shortcodes | [MARKDOWN_XSS.md](MARKDOWN_XSS.md) |
| Event kinds / paywall product rules | [NIPS_AND_EVENT_KINDS.md](NIPS_AND_EVENT_KINDS.md) |
| Web of Trust badges | [WOT.md](WOT.md) |
| Security lab page (`/lab`) | Snapshot HTML; `./scripts/push-lab-snapshot.sh` → `/opt/ngit/data/lab-snapshot/` |
| Local dev | [LOCAL_SETUP.md](LOCAL_SETUP.md) |
| Doc links to our repos on gittr (not GitHub) | [gittr-repo-links.md](gittr-repo-links.md) |

---

## Prerequisites

- Ubuntu 20.04+ (or similar), sudo
- **Node 22.23.4+** (Next.js 16 still accepts 20.9, but Node 20 is end of life and got no build for the 21 Oct 2026 release: Brotli decoder CVE-2026-111497, TLS hostname checks, and the eMudhra CA distrust). Production `gittr-frontend` runs Node 22.23.4 from NodeSource. **yarn** (preferred; `ui/yarn.lock` is canonical). Keep `ui/package.json` `dependencies.next` and `devDependencies.eslint-config-next` at **16.4.6** or newer. **16.4.1** is the October 2026 security release: GHSA-2464-fhr4-w9xw (image optimizer RCE when SVG is optimized; gittr sends local `/logo.svg` through `next/image` and leaves the optimizer on), GHSA-673q-mjm6-r5xr (`use cache` typed-array RCE — gittr has no `use cache` and does not turn on Cache Components; upgrade anyway), and CVE-2026-94482 / GHSA-p3m5-59mp-jv5r (Server Actions DoS — gittr has no `"use server"` functions; the lockfile still matched). Do not enable `cacheComponents`. 16.3.8 stays the floor for the September advisories that 16.4 still includes: GHSA-vcvr-r3jv-pc5j / CVE-2026-94545 (Node.js `next/og` `ImageResponse` RCE — gittr renders share cards on the Node runtime and puts repo name, owner, and About text into the SVG, so 16.3.4 was actually exposed; patched in 16.3.6), GHSA-cjq9-62q9-8jv4 image-optimizer SSRF, GHSA-4jqv-mc3x-m676 / GHSA-mcj8-r9mp-w47p cache poisoning, and GHSA-f87g-xv8r-7p7x metadata-image `dynamicParams` bypass. Older floors still apply: GHSA-2xp9-vwfh-vxw4 AVIF image-optimizer RCE; CVE-2026-75604 Windows-only RCE — gittr.space is Linux, but the lockfile still matched on older 15.x. Next 16 loads request middleware from `ui/src/proxy.ts` (the old `middleware.ts` name is gone; that file also stamps `x-gittr-pathname` / `x-gittr-search` for vanity `/DisplayName/repo` 307s; Twitterbot/Telegram skip the HTML 307 so share cards keep About; vanity `opengraph-image` / `twitter-image` 307 to the npub card from the image route because layout does not wrap them). Do **not** `tsconfig` path-map `nostr-tools` onto `lib/index.d.ts` — Turbopack will bundle a types-only stub and `nip19.decode` becomes undefined. Keep `resolutions.postcss` at `^8.5.23` or newer (CVE-2026-69153); the declared `devDependencies.postcss` range must not go below that. Pin `resolutions.browserslist` to **4.28.7+** (CVE-2026-73088 / CVE-2026-73089; Autoprefixer still asks `^4.21.4`), `resolutions["@xmldom/xmldom"]` to **0.8.15+** (CVE-2026-83610; kept so a future `plist` install cannot resolve `^0.8.8`). Do **not** re-add `@capacitor/android`, `@capacitor/cli`, or `@capacitor/core` — they were unused devDependencies. The official Android app is the Kotlin WebView in `android-app/`, not a Capacitor shell. `@capacitor/android@7.4.4` matched CVE-2026-103922 (GHSA-rvm3-566m-v7fv): a link in a Capacitor WebView can load remote content at the app origin via `/_capacitor_http_interceptor_`. Upstream fix is 7.6.9; this repo does not ship that runtime, `resolutions["js-yaml"]` to **4.3.2+** (CVE-2026-84375 / GHSA-2883-xcg3-v3hh; ESLint still asks `^4.1.0` — stay on the 4.x line), and `resolutions.sharp` to **0.35.4+** (GHSA-rgj7-g3m4-5g8c libheif; used for repo OG images; 0.35.5 is also the sharp workaround for the SVG image-optimizer RCE). Pin `resolutions.zod` to **4.6.7** (CVE-2023-54404 / GHSA-mrhx-c7xc-m3w5). Zod 3 is inside that range and will not get another release. gittr only checks `NODE_ENV` in `ui/src/env.mjs` (no array schemas). `eslint-plugin-react-hooks` also resolves zod, and the Dependencies tab marks every zod pin as direct, so one resolution has to lift both copies. Keep the `ui/yarn.lock` `brace-expansion` copies on **1.1.21** and **5.0.13** or newer (CVE-2026-102276 / CVE-2026-102277 / CVE-2026-102278). Do not add one `resolutions.brace-expansion` pin: minimatch still needs 1.x and 5.x, and Yarn would collapse them. Keep `resolutions.dompurify` at **3.4.17** or newer (CVE-2026-116802 / CVE-2026-116803 / CVE-2026-116804, plus GHSA-p98j-92pf-mc4p; mermaid pulls it in). Keep direct `rimraf` on **6** so the lockfile stays on glob **14.0.2+** (CVE-2026-118773). Do not put a bare `resolutions.minimatch` pin: eslint still needs minimatch 3. The eslint parser's minimatch 10 is overridden with `**/@typescript-eslint/typescript-estree/minimatch` at **11.0.9** or newer (CVE-2026-118764). A key without the leading `**/` does not match a scoped parent in Yarn 1.
- **Go 1.26.10 or 1.27.3+** to build the bridge. `ui/gitnostr/go.mod` still says 1.25, which compiles, but that toolchain does not include the eMudhra certificate block. Production `git-nostr-bridge` is built with Go 1.26.10. Docker builds need the same toolchain — [GIT_NOSTR_BRIDGE_SETUP.md](GIT_NOSTR_BRIDGE_SETUP.md).
- **git**, **openssh-server**, **nginx**, **certbot**
- DNS for your web host (and optionally `git.` + `pages.` subdomains)

```bash
node --version   # >= 22.23.4 (22.23.4, 24.22.1, or 26.12.1)
go version       # >= 1.26.10 (1.26.10 or 1.27.3; 1.25 has no eMudhra block)
git --version
```

---

## 1. Clone and build UI

```bash
git clone git@git.gittr.space:arbadacarbaYK/gittr.git
cd gittr/ui
yarn install
cp .env.example .env.local
# edit .env.local — domain, relays, optional GitHub OAuth, LNbits, Blossom URLs
yarn build
```

**npm advisory floors** (`resolutions` in `ui/package.json`): `next` 16.4.6, `zod` 4.6.7, `sharp` 0.35.5 (librsvg), `source-map-js` 1.2.2, `postcss-selector-parser` 7.1.6, `katex` 0.18.4. `katex` 0.18.5 and later pull `commander` 15, which refuses Node 20. 0.18.4 stays pinned so a machine still on Debian's Node 20 package can install; production itself is Node 22.23.4. `braces` 3.0.3 is still the newest publish on npm, so the Dependencies tab keeps that one OSV hit until upstream ships a release past 3.0.3. Tailwind’s file watcher (`micromatch` / `chokidar`) pulls it in. gittr does not expand visitor-supplied brace patterns.

**Env notes (production):**

- `NEXT_PUBLIC_NOSTR_RELAYS` should match bridge `relays` in `git-nostr-bridge.json`. **Explore** dials gittr’s NIP-34 set (`relay.gittr.space`, ngit, shakespeare, …) plus the visitor’s Settings → Relays (NIP-65) list. Explore does **not** fan-out every announce `relays` tag (that used to open hundreds of sockets). **Code tab does** subscribe to the announcement’s public `relays` tags — that is how a repo that only lives on the owner’s custom public relay is found. Dead GRASP (`git-01.uid.ovh`, `ngit-relay.nostrver.se`) and `/grasp` clone paths are not opened as WebSockets. **On gittr.space only:** skip localhost, `.local`, RFC1918, Tailscale `*.ts.net`, and CGNAT `100.64/10` so Chrome never asks for LAN access. Public owner relays (orangepill, atlas, shakespeare, ngit, nostrhub, stewlab, …) stay. Hetzner never `git clone`s those LAN hosts; viewing foreign GRASP is still a temp fetch, not a disk copy. CSP `connect-src` uses `wss:` / `ws:` so custom-port public relays can connect.
- If Next runs as a different user than the bridge, set **`GIT_NOSTR_BRIDGE_DB`** and **`GIT_NOSTR_BRIDGE_REPOS_DIR`** to the bridge’s absolute paths (see `.env.example`).
- Optional: `PUBLISHER_BLOCKLIST` / `NEXT_PUBLIC_PUBLISHER_BLOCKLIST` — hides listed pubkeys from explore/repos/sitemap (server `ui/.env.local` only). Pages directory: gateway **`CURATION_USER`** + deploy sync. After adding a pubkey, also republish the public NIP-51 kind `10000` mute list with `scripts/publish-gittr-pages-mutelist.cjs` — see [GITTR_PAGES_CURATION.md](GITTR_PAGES_CURATION.md).
- Push paywall, NIP-34 tag shape, Pages/Blossom behavior: [NIPS_AND_EVENT_KINDS.md](NIPS_AND_EVENT_KINDS.md) and in-app Help — not repeated here.
- **GitHub / Forgejo upstream tabs**: Issues/PRs/Releases soft-refresh from GitHub when `sourceUrl` is github.com, and from Forgejo/Gitea `/api/v1` (including Codeberg and self-hosted) for those hosts. **GitLab issues/MRs are not live-synced** (files and Releases still work). Commits stay GitHub-only. **ToDo** imports GitHub Projects V2 as a one-way seed, then Push publishes kinds 30301/30302 to Nostr and does not write back to any forge. **Discussions:** forge repos stay read-only; Nostr-only repos use NIP-23 with a **Nostr vs this-browser** switch. The ToDo tab **Quick Add** list uses the same open-issue cache. Releases persist in `gittr_releases__*` so the tab works without a prior Code visit. Optional `GITHUB_PLATFORM_TOKEN` improves GitHub rate limits.
- **Discussions (NIP-23 kind 30023)**: on **Nostr-only** repos the thread is on relays and this browser keeps a cache in `gittr_discussions__*` (legacy `gittr_discussions_<entity>_<repo>` is still read). List refetch writes that cache so a laptop restart still shows rows while relays answer, and subscribe uses npub **and** hex `#repo` plus NIP-34 `#a`. A **Nostr / This browser** switch picks which copy to show when they differ. **Forge-backed** repos show GitHub Discussions only (read-only). A `QuotaExceededError` on save is **origin localStorage** (~5–10MB), not a signing or relay quota. After a successful publish, gittr opens the event even if the cache write fails, and owner Delete is NIP-09 kind 5. Dependencies scan skips `*.test.*` / `node_modules` (those console lines were not filling storage).
- **App announce (NIP-82 / Zapstore)**: owners publish from the repo Code sidebar (**Nostr Apps** = latest forge Release tag) or Releases tab (**Announce on Nostr** on a chosen tag). Same panel and events either way; never a tagless app. A Nostr version without a leading `v` still matches the forge tag (`1.0.0` ↔ `v1.0.0`). Requires a linked GitHub/Codeberg/GitLab/Forgejo `sourceUrl` with a forge **Release** that includes an announceable binary (APK preferred for Zapstore Android; AppImage/DMG/`tar.gz`/MSI/EXE/IPA also work). Optional sibling binaries on the same tag with verified sha256 are extra NIP-82 assets. gittr does **not** store binaries. Default kind `3063` `url` is the forge download. Optional checkbox **pin to public Blossom** streams the file through gittr (no disk) to `blossom.primal.net`, `blossom.ditto.pub`, and the third public Blossom host on the server allowlist, and rewrites `url` if that succeeds; pin failure still publishes the forge URL. Announcing does **not** commit the APK into the git tree. The Code-tab **Links** row shows the catalog **app name** (same as `/apps`) and is hydrated from the author-scoped catalog for every visitor (same row owners already get after announce / Push). Duplicate App rows for the same package id are collapsed. Removing a listing keeps that link so the next Push still publishes it (stray `GITTR` is still dropped). **Third-party apps cannot pin to `blossom.gittr.space`.** Other apps still get an `icon` when Settings has a public logo URL or the repo has a `logo.*` file on GitHub/Codeberg/GitLab (relative `/logo.svg` is rewritten to a raw forge URL), or `icon:` in their `zapstore.yaml`. Screenshots come from that same yaml’s **`images:`** list (repo-relative paths rewritten to raw forge HTTPS, or already-https URLs). Other apps can paste extra HTTPS URLs in the announce panel; gittr’s own listing does not show that box (shots always come from `ui/public/zapstore/`). `GET /api/repo/zapstore-yaml?sourceUrl=…` reads only repo-root `zapstore.yaml` / `.yml`. The operator gittr repo (`space.gittr.app`) can pin to Pages Blossom — that pin is on by default — and the announce includes the dark-plate bird icon, Zapstore screenshots at `https://gittr.space/zapstore/*.png`, plus the product about (“Decentralized and discoverable Nostr gits, apps and pages”). **Your Apps** (`/apps/mine`) lists the signed-in author’s NIP-82 cards; **Remove listing** NIP-09-deletes one app id (leave `space.gittr.app`, drop leftover `GITTR`) and keeps the App (id) Links row for the next Push (stray `GITTR` is still stripped). Blossom bytes stay. Announce copies the repo’s NIP-34 topics onto kind `32267`. `POST /api/repo/forge-release-blossom-pin` is the pass-through (signed kind `24242`). `GET /api/repo/forge-releases` is announce-gated (optional `tag=`; omit = latest). `GET /api/repo/forge-release-list` is the Releases tab asset list. The Releases tab also **reads** NIP-82 kinds `30063`/`3063` without a forge `sourceUrl`. **New listing** on Releases is browser notes only (no file attach). Nostr-only repos cannot announce an installer from gittr until hashed-file upload exists. Optional `GITHUB_PLATFORM_TOKEN` improves GitHub rate limits. Operator-facing help: `/help#releases` and `/help#publish-pages-apps`. Integrator notes: [gittr-helper-tools `nip82-software-announce`](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr-helper-tools?file=snippets/nip82-software-announce/README.md&branch=main). See NIP-82 section in [NIPS_AND_EVENT_KINDS.md](NIPS_AND_EVENT_KINDS.md).

PWA: optional; needs HTTPS in production (`ui/public/site.webmanifest`, `sw.js`).

**gittr as a Nostr Android app:** other stores (Zapstore, gittr `/apps`) index **GitHub Releases with an APK**, not “install from git”. Official installer tags are **`v1.0.0` and up** (do not cut `0.x` now that gittr is on Zapstore). Pushing a `v*` tag runs [`.github/workflows/build-apk.yml`](../.github/workflows/build-apk.yml): a thin WebView APK (`space.gittr.app`) that opens `https://gittr.space`. F-Droid text and screenshots are in `android-app/fastlane/metadata/android/en-US/`. The inclusion recipe is `android-app/fdroid/space.gittr.app.yml` (maintainers submit it). `subdir` is `android-app/app`, where Gradle writes `build/`; do not set `output`. The GitLab merge request description has to be F-Droid’s App inclusion template; a free-form description is closed unread. The reviewer declined !52244 as a website wrapper; further recipe edits will not change that. The phone install path stays Zapstore and the GitHub APK. Zapstore shows the publisher only after a kind `30509` ownership proof for the APK certificate. Publish on Nostr signs that proof for gittr’s release certificate and sends the listing to `relay.zapstore.dev`. Republishing the app events alone does not create the proof. F-Droid builds stay unsigned (`version.properties`); only Zapstore CI passes `-PsignWithCiKeystore`. An F-Droid install does not offer the GitHub APK download. It does **not** static-export Next.js (App Router cannot). Sources live in [`android-app/`](../android-app/README.md). Root [`zapstore.yaml`](../zapstore.yaml) is the Zapstore whitelist file (`repository` + owner npub, plus `icon` and `images` phone screenshots under `ui/public/zapstore/`). After the GitHub Release has the `.apk`, announce that tag from the gittr repo **Releases** tab / **Nostr Apps** using app id **`space.gittr.app`** (keep that id on republish — a different `d` tag is a second listing). The form pins the APK to `blossom.gittr.space` (other apps cannot). Other publishers fill **`images:`** in *their* `zapstore.yaml`; gittr’s announce copies those links. Optional `zsp publish -y zapstore.yaml` from a machine with `SIGN_WITH` (nsec or bunker) — never store an nsec in Actions. Optional GitHub secrets `ANDROID_KEYSTORE_BASE64` + passwords override the public CI keystore in `android-app/keystore/`. Digital Asset Links: `ui/public/.well-known/assetlinks.json`. APK users get **Update app** in the avatar menu (and the phone hamburger when signed out). That calls `GET /api/repo/gittr-android-latest` (GitHub’s latest `v*` APK; 5‑minute server cache) and opens the GitHub download in the system browser — not `blossom.gittr.space`, which would stay inside the WebView. The `/apps` card for **`space.gittr.app`** uses that same GitHub latest so it does not lag Zapstore when the NIP-82 catalog still has an older `30063`. The live site inside the wrapper already updates on deploy; this check is only for a newer installer. Android WebView / installed PWA often report `env(safe-area-inset-top)` as 0 while still painting under the status bar — the site floors that inset so Home / Search / New sit below the OS icons and stay tappable. On **Your repositories** (`/repositories`), the repo name sits on its own line on phones so Live on Nostr / Public badges cannot squeeze it to `gi…`.

### Homepage trending leaderboard (server snapshot)

The homepage cards call **`GET /api/stats/platform-leaderboard`**. The numbers are pushes, pull requests, and issues from the **last 7 days**, not all-time. The snapshot records `windowDays: 7`. An older file without that field is the previous all-time list, and the homepage keeps the old card titles until this job replaces it. Heavy Nostr relay scans run **outside** live Next:

- Cached JSON: **`ui/data/platform-leaderboard-snapshot.json`** (written by standalone `scripts/refresh-platform-leaderboard.mts`).
- API serves disk/memory only (sub-second). Emergency `?refresh=1` still exists but avoid it on a sick box.
- After deploy, warm once: `systemctl start gittr-leaderboard-refresh.service` (or wait for the hourly timer).

```bash
./scripts/install-gittr-leaderboard-timer.sh YOUR_SERVER_IP
```

This installs `gittr-leaderboard-refresh.timer` (hourly) and a oneshot that runs `npx tsx /opt/ngit/scripts/refresh-platform-leaderboard.mts` with `WorkingDirectory=/opt/ngit/ui` (`MemoryMax=1200M`). Unit files live in `infra/systemd/`. Local `yarn dev` with no snapshot file is covered in [LOCAL_SETUP.md](LOCAL_SETUP.md).

The same job writes `ui/data/launcher-widget-enrich.json` (descriptions, Nostr stars, GitHub stars for the tile) and `ui/data/launcher-widget-names.json`. Those files are server cache. Do not upload a laptop copy. `GET /api/widgets/launcher` only reads disk. `GET /api/widgets/wot?set=git&from=<npub>` and `?set=apps` ask the trust oracle for the rows on that tile and return hop counts of 1 or more. The two tiles do not share one lookup budget. Each tile asks for its own rows, up to 40 keys, so app authors are actually looked up. Omalauncher tiles live in `ui/public/omalauncher/`. The phone install page is `/omalauncher` (a real route, so that path is not treated as a profile). Its Add buttons open the public tile page (`https://simonschubert.github.io/omarchy-widgets/w#…`). On Android, that page's own Open button hands the tile to Omalauncher. A direct `intent:` link from the gittr app was a dead tap, because the app cannot launch that scheme as a normal link. The widget store is [SimonSchubert/omarchy-widgets](https://github.com/SimonSchubert/omarchy-widgets): a pull request puts `nostr-git.owl` at `widgets/<github-username>/nostr-git/widget.owl` and `nostr-apps.owl` at `widgets/<github-username>/nostr-apps/widget.owl`. Folder names are lowercase. Check with `java -jar tools/owl.jar review` from that repo.

Check status: `systemctl list-timers gittr-leaderboard-refresh.timer` and `journalctl -u gittr-leaderboard-refresh.service --since today`.

### SEO sitemap repo index (daily, explore-class)

`/sitemap.xml` prefers a **disk snapshot** of public repos (same filters as explore/sitemap: deletions, private, blocklist, unusable clones); live relay fan-out only if that snap is missing or `SITEMAP_LIVE_NOSTR=1`. Install the daily timer so the snapshot stays warm:

```bash
./scripts/install-gittr-seo-repo-index-timer.sh YOUR_SERVER_IP
```

- Runs **standalone** `scripts/refresh-seo-repo-index.mts` (own Node/tsx process; does **not** curl live Next). Timer uses `Persistent=false` so mid-day install does not catch up a missed run
- Writes `/opt/ngit/ui/data/nostr-seo-repos-snapshot.json`; `ExecStartPost` mirrors to `/opt/ngit/data/lab-snapshot/` for lab agents (cheap `cp`)
- `/sitemap.xml` prefers that disk snapshot (including a stale one); live relay fan-out also runs if the snap is missing or older than 14 days, then merges so a failed nightly job cannot blank the starter. `/api/explore/seed` always serves the disk snapshot + `nostr-pushed-repos.txt` (stale-ok).
- Per-app URLs (`/apps/{id}`) come from the live software catalog snapshot (`ui/data/software-catalog-snapshot.json`) — also server-owned; do not upload a laptop copy. Sharing one of those URLs paints a per-app card (name, author, summary, license, tags, icon) from that snapshot; the generic Apps splash stays on `/apps` only. Hubs `/nostr-git`, `/apps`, `/help`, `/bounty-hunt` are listed as static sitemap entries.
- See [SEO.md](SEO.md); keep `gittr-frontend` `MemoryMax` on small VPS

Optional: kick the same oneshot after other indexing (`systemctl start gittr-seo-repo-index-refresh.service`) — do **not** curl `?refresh=1` into live Next for the daily job.

### Homepage “Recent repositories” (live relay query)

The **Recent repositories** strip is **not** taken from the 3h leaderboard snapshot. It uses a separate endpoint so pushes show up without waiting for the heavy platform stats job:

- **`GET /api/stats/recent-repos`** — queries **`PROFILE_REPOS_RELAYS`** for kind **30617** announcements, sorts by announcement `created_at`, returns up to 12 repos. Homepage **Recent repositories** and Explore’s **first 12 cards** use this same list (Explore does not rank the SEO snapshot as “newest”). Relays include ngit / Shakespeare / NostrHub, not only the slim stats set.
- Soft-deleted repos (`content`/`tags` with `deleted:true`, see `repo-deleted.ts`) are excluded — a delete republish must not appear as a “new” recent repo. Explore also hides those; leftover SEO rows without a live tombstone are not “deleted showing by accident,” they are a different catalog.
- **Server memory cache ~45s.** If that copy exists, the request returns it immediately and refreshes relays in the background — the page must not wait on a relay scan (that stalled every document, including repo clicks). The response is `Cache-Control: private, no-store` and the page fetches once with `cache: "no-store"` (8s abort). The saved `gittr_cached_recentRepos` row is that live list for instant paint, not the 3h leaderboard snapshot. The relay query asks for the newest **40** kind-30617 events, not 800.
- The UI shows this list for **both logged-in and logged-out** users (do not substitute the visitor’s localStorage sync — that caused mismatched homepage lists).
- Warm after deploy: `curl -sS https://YOUR_DOMAIN/api/stats/recent-repos | head` (first call can take several seconds while relays respond).

### Homepage “Recent Activity” / “Your recent activity”

- Same list for **logged-in and logged-out**. It is **not** this browser’s `gittr_activities` (that used to fill the grid with Imported/Created from localStorage when the leaderboard snapshot was empty). The saved snapshot may paint first; the live leaderboard and recent-repos responses replace it. Do not parse `gittr_activities` on mount just to see if it is empty — that multi‑MB read held the live list back and froze clicks. Local bounty/merger scans stay on idle and reuse a parsed copy.
- Sources: live **`GET /api/stats/recent-repos`** (kind 30617), leaderboard issues/PRs/commits when present, **`GET /api/nostr/software-catalog?summary=1`** (newest NIP-82 apps from the saved snapshot only — this request must not start the Zapstore walk), **`GET /api/gittr-pages/status-sites?limit=24&sort=updated`**. Caps so a repo-announce flood cannot hide apps/pages (up to 8 repo-lane + 3 apps + 3 pages). The full `/apps` catalog (`GET /api/nostr/software-catalog`) pages Zapstore at 50 events at a time (`until` walk — their relay rejects a 4000-event kinds-only REQ as too vague), unions into `ui/data/software-catalog-snapshot.json`, and returns `backfilling: true` until that walk finishes so **Listed** can grow past the ~509 backup-relay window. **Listed ~3300** after a full walk is unique `pubkey` + package id in one merge (not Zapstore-count plus a second pile): ~3000 are Zapstore’s indexer republishing an F-Droid-style catalog, a few hundred are every other Nostr publisher. NIP-09 kind 5 (same author) is applied on the snapshot and on `/apps` even when the server catalog is used; a first-wave scrape must not rewind a deeper `until` cursor.
- Apps/pages fetches abort after 6s so a cold catalog scrape cannot stall the homepage; they fill in when the hub cache is warm.
- Cards deep-link to the matching tab (`/pulls`, `/issues`, `/commits`, `/releases`, or a specific PR/issue id when known) and use a hard navigation to avoid soft-router crashes into heavy repo pages. Issue/PR detail and the repo tab lists query **`repoNostrQueryRelays`** (env relays **plus** NIP-34 discovery: ngit, Shakespeare, nos.lol, …). The leaderboard snapshot already uses nos.lol; a gittr-only browser subscribe used to show “Pull request not found” for those same homepage rows. Commits for foreign GRASP remotes (ngit/Shakespeare/custom) use a **temp shallow git log** (`cloneUrl` on `GET /api/nostr/repo/commits`) — we do not mirror those hosts onto git.gittr.space. The file diff for one commit is `GET /api/nostr/repo/commit-diff` and stays on the branch in the query (`refs/heads/<branch>`); it does not substitute master when that branch is missing.
- Once a repo’s file list is on screen, the Code tab does not keep a “Fetching from sources…” spinner for the slower mirrors. Those leftovers are marked skipped after a couple of seconds.
- A click that **changes the page** (header, logo, repo tabs, owner name) uses a normal browser load (`shouldHardNavigate`). `router.push` was waiting on whatever the current page was still doing, so the click looked dead, then a blank slot, then the next page still fetching its cards. Same-page updates (a file query on the same path) stay in place. Browser document loads skip the Nostr title lookup (`shouldUseFastDocumentMetadata`); Twitter/Slack/Google still get the full title. Explore and Apps do not wrap the whole screen in `useSearchParams()` — that made `/explore` HTML a black “Loading…” until the script ran. Pages opens in this tab. Do not inline the whole directory into that HTML; a 48-card document delayed first paint by seconds and pinned the Node process to one CPU core.
- `GET /api/github/proxy` remembers a GitHub rate-limit 403 for this Node process and answers locally until `x-ratelimit-reset`. Do not keep calling GitHub (and logging) on every file-list retry while the token is exhausted.
- The header does **not** prefetch Home, Explore, Issues, Pulls, Apps, or Lab. That preload rendered those heavy pages on every repo view and kept the Node process on one CPU core.
- `GET /api/nostr/profile-repos` runs one relay scan at a time. A saved copy is returned immediately (about 20s when the scan finished, about 60s when it timed out) and a refresh runs behind that response, so a repo page cannot keep the homepage waiting on relays. Star, Code, and Settings share that same lookup in the browser for 8 seconds.
- **Most Active** names, **Trending this week**, **Recent repositories**, and bounty rows use a normal link plus a full document load (`leaveHome`). **See all repos** and **Explore repositories** do the same — a Next.js `<Link>` to `/explore` soft-navigated while the homepage was still working, so Repos filled in as a long timelapse. Home writes that recent list into session storage; Explore paints those cards before it parses the full `gittr_repos` cache. Soft `<Link>` plus `history.replaceState(null)` while a README hydrated also bounced back to `/`. Code-tab query updates keep Next’s `__NA` history state (`replaceAppUrl`).
- The homepage fetches the leaderboard **once**. Do not poll every few seconds when `topUsers` is empty — that refresh loop kept React busy and made the same clicks feel dead. `refreshing: true` is the only reason to poll again.
- The header’s all-repos issue/PR warm does **not** run on `/`. On other pages it waits until the browser is idle, and relay bursts update the badge about twice a second instead of once per event.

### Global `/issues` and `/pulls` list controls

The aggregate Issues and Pulls pages use real menus (not decorative GitHub placeholders):

- **Source** — All repos / Hide forks / Forks only (real `forkedFrom`: GitHub parent or gittr `/npub/repo`, not a self-import GitHub URL)
- **Group** — Group by repository (collapsible sections) or Flat list
- **Sort** — Recently updated / Newest / Oldest

Prefs and collapsed repo keys persist in `localStorage` (`gittr_issues_list_*` / `gittr_pulls_list_*`). Default group is **By repo**; on first visit every repo section starts **collapsed** (expand/collapse choices are remembered afterward).

Nostr issue/PR links use the **event id** (`/issues/<64-hex>` or `/pulls/<64-hex>`). Lists show the first 8 hex chars for those rows — not a local `#2` that can collide with GitHub #2. GitHub-imported issues and PRs use the forge number (`/pulls/12` is GitHub PR #12). Close or merge forge copies **on GitHub/Gitea/GitLab**; gittr comments on a forge row stay on gittr/Nostr and are not written back. Bounties pay when a **gittr Nostr PR** is merged here — a GitHub merge does not pay. gittr-mcp `closeIssue` / `mergePullRequest` / `markPullRequestMerged` refuse forge `issue-N` / `pr-N` ids.

### Profile repo list (same for everyone)

Profile pages show repositories to **everyone** (no login required) via the server. Logged-in vs logged-out must **not** change the repo grid — only **Follow** and **In your network**. Unpublished / private rows belong on **My Repositories**, not the public profile.

- **`GET /api/nostr/profile-repos?ownerPubkey=<64-char-hex>`** — fetches kind **30617/30618** for `authors: [pubkey]` on **`PROFILE_REPOS_RELAYS`** (stats relays + NIP-34 discovery: `relay.ngit.dev`, shakespeare, nostrhub, and the other public git relays), then a second pass (cap 6) on that author’s own relays: `relays` tags and clone hosts from any announcement already found, plus their kind **10002** (write, then unmarked, then read). Discovery alone only has the copies that landed there — a personal git relay such as `wss://git.sprovoost.nl` holds the rest, and treating a 4-row discovery EOSE as the full list was the bug. Slim `PLATFORM_STATS_RELAYS` alone misses NostrHub/ngit-only announcements. The API waits for **named EOSE from every relay in that pass** (not a raw callback count — two filters used to finish after ~3 of 6 hosts). A scan is cached as complete only when the owner-relay pass finishes; if there is no owner relay to add, discovery EOSE is enough. Home, LAN, Tailscale, dead GRASP (`uid.ovh`, `ngit-relay.nostrver.se`), and `/grasp` paths are not dialed. Rows include `name` / `description` from 30617 tags when present; **30618** updates activity timestamps on **live** repos without wiping announcement text. A repo is **live** only when the **latest kind 30617** for that `d` tag is not soft-deleted — a later 30618 (or an older live 30617) must not keep a deleted repo in the list (My Repos heal popup uses this list). Repo chrome (Star event id, Public/Private, Refetch `source`, Commits clone URLs, new Issue/PR `d`) must use this same list via `resolveLiveRepoAnnouncement`.
- The profile page passes the decoded hex pubkey (npub URLs are decoded client-side; do not pass npub to this API).
- **Visitor `gittr_repos` is not the catalog.** Do not paint the browser cache as the profile list (logged-in people often have a handful of that author). The grid is `enrichNetworkProfileRepos`: Nostr rows only; localStorage may fill About/logo on matching cards. An empty or smaller API result must **not** wipe a larger live list (`unionProfileRepoCatalog`). `public-read:false` stays off the public profile (use My Repos). Kind **30617** query `limit` is **2000**; scan timeout **15s**; a timeout response is **`Cache-Control: no-store`**.
- The profile also **subscribes live** on the same relays as Code-tab file fetch (`profileRepoRelaysForClient`: `NEXT_PUBLIC_NOSTR_RELAYS` + NIP-34 discovery), then the same owner-relay pass as the API (`profileOwnerExtraRelays`). That is why a repo page can find `marlowe` on ngit while a cache-only profile grid showed 0–1 cards, and why a profile used to stop at the handful of announcements copied onto ngit. Once `profile-repos` returns rows, the “Loading repositories from Nostr” line goes away; the live subscribe can still add cards without keeping that line up.
- **`/explore`** first-subscribes the NIP-34 / GRASP set (`exploreImmediateDiscoveryRelays`: gittr, ngit, Shakespeare, NostrHub, and the other public git relays) and only then Damus/wine/etc. The first cards are **Home’s live recent-repos list** (cached in `gittr_explore_homepage_pins` so a 3000-row SEO catalog cannot paint first). The live catalog is kept in a **module-level session list** so leaving Explore and coming back paints immediately (localStorage is only a quota slice of ~30 rows). Seed/SEO cards are the long-indexed snapshot and must not look like “done.” Extra discovered relays are subscribed **once** per host. Verbose Explore logs: `localStorage.gittr_explore_debug=1` (default off — EOSE used to print a line per repo and freeze the tab).
- While that request is in flight, saved repos for this npub paint immediately and the count shows **N+**. The relay list **replaces** them (cache-only rows are dropped). **“Loading repositories from Nostr…”** is only the empty stand-in when this browser has no saved rows yet — not a fake **0**.
- Response is **field-merged** with local repos (`mergeProfileRepoList`): sparse network rows must not erase About text, display names, or `userRole` (owner cards flipping to contributor green).
- Below Repositories, the same profile also lists that person’s **Pages** (from **`GET /api/gittr-pages/status-sites`**, filtered by author pubkey / `npub…` site hostname) and **Apps** (from **`GET /api/nostr/software-catalog?author=<hex>`**, author-scoped NIP-82 scrape — not the full Zapstore catalog). That scrape includes Zapstore `#p` republications, then **one card per package id** (`preferOwnerSoftwareApps`) so Amber/Citrine are not listed twice. Dead `cdn.zap.store` icons are dropped at parse (DNS no longer resolves); profile and `/apps` cards hide a broken `<img>` and show the **package** tile (same chrome as `/pages` Globe tiles). Both sections start after browser idle so they do not fight `profile-repos` / metadata. UI: `ProfilePagesAppsSections` uses `SoftwareAppDirectoryCard` / `GittrPageDirectoryCard`. Each card has a share icon beside the title: Apps shares the gittr listing (`/apps/{id}`); Pages shares the live site URL. Phones open the system share sheet; otherwise the link is copied. App card actions sit on one full-width row under the icon: the site link is labeled **Web** (profile and `/apps`), next to Repo / Releases, so a long APK version does not drop Website onto a second line. The `/pages` hub loads the first **48** cards (`?limit=48&sort=updated`, newest Push Manifest / snapshot first) then hydrates the rest; the API caches the processed directory ~15 seconds. Search runs as you type over the loaded list (site name, `d` tag / hostname, description, gateway author, and kind-0 display names). After **Push Manifest**, gittr calls `GET /api/gittr-pages/ingest` so `pages.gittr.space` loads that pubkey+d from `wss://relay.gittr.space` immediately (live subscribe, not a 10-minute bulk REQ). The success dialog matches repo Push (`✅` live, `⚠️` if relays or the directory still need a moment, `❌` on fail). Hub cards match `/apps` density: three columns on desktop (`md` two, `lg` three) on the same ~95% chrome as the header (Tailwind `container` used to cap that at 1280px), hostname, kind-0 avatar / nip05 / TrustBadge from `authorPubkeyHex`, Named vs Npub-site pill, paths / snapshots / hits (gateway JSON already had those fields). The `/apps` hub paints 48 cards then Load more (newest NIP-82 announce first — same window as Pages — that only limits TrustBadges / painted cards). Search hides cards; it does **not** stop the catalog. After the server snapshot (`GET /api/nostr/software-catalog`) succeeds, `/apps` does **not** keep a live 4000/12000 NIP-82 scrape running (that starved owner-name and header clicks even with one card visible). Leaving `/apps` pauses remaining catalog `setState` (chrome Home/logo/nav dispatch `gittr:pause-heavy-catalog`; in-app links pause on pointer-down). Soft nav off `/apps` uses the same **1.2s** hard fallback as Home from Code. Owner names on `/apps` and `/pages` open `/{npub}` in a **new tab** (`target=_blank`) so the directory stays put — Pages authors were previously plain text. `/apps` shows **Repo** for source you can audit: NIP-34 `a` / gittr.space path when present (catalog slim must keep that `a` tag), else the NIP-82 `repository` tag (Zapstore’s cloneable git URL). Official `space.gittr.app` prefers the gittr Code tab. **Releases** is the forge downloads page when that URL is distinct from the tree. `/pages` shows **Repo** when `gittrRepoPathForPagesSite` can name the repo (platform reverse map `gittr-docu` → `gittr`, a repo-shaped site title, or a d-tag that already is the slug).
- Profile load priority: paint header + local/network **repos** first (eager grid — do **not** use `useDeferredValue` for cards while counts use live `userRepos`, or you get “Repositories (107) / Load more 59 remaining” with an empty grid for minutes); defer contribution-graph Nostr activity and Pages/Apps; cap per-repo `#a` PR/issue fan-out. Avoid render-path `console.log` of `userMeta` (that caused production console storms and made the page feel stuck). Profile cards skip scanning fat `repo.files` for logos. Clicking a card stashes its `clone[]` and hard-loads the Code tab so the file list does not wait on a second profile-repos relay scan (that wait was the slow “timelapse” before files appeared). Foreign GRASP clones (ngit, Shakespeare, …) are listed via `/api/git/repo-files` directly — do not 404 `/api/nostr/repo/files`, `refs`, or `tree-last-commits` first.
- Folder README / openFile: try **multifetch `successfulSources`** (and their `resolvedBranch`, e.g. `master`) **before** gittr bridge. Use the **first winning clone immediately** — do not wait for the rest of the parallel file-fetch race, and do not re-run README when later sources are appended. Bridge-first on foreign GRASP repos caused a main/master 404 storm while pyramid already had the tip. Sticky-skip bridge after a full miss. Do **not** await Amber `ensureBootstrapped` on browse — fire-and-forget + `maxConcurrent: 2` on multifetch stays as-is.
- Code tab file list: git discovers the default tip from **HEAD** (any branch name). That listing must paint on first visit and after leave/return. Do not wipe a cached tree because the URL still says `main`. Only an explicit branch pick in the dropdown is a different tree. Empty or non-displayable local cache never blocks a successful listing. Console `Keeping local tree instead of remote (N)` with `0 files` on screen was that apply-gate bug (see [FILE_FETCHING_INSIGHTS.md](FILE_FETCHING_INSIGHTS.md)). Do not clear `isInProgress` / retry-storm `/api/git/repo-files` just because clone URLs exist and the tree is still empty — wait for the in-flight race (retry budget 2). README can paint from the 30617 JSON while the tree is still empty; a `relay.*` homepage in `clone[]` is not git — still infer well-known GRASP and query the announcement’s own relays.
- **PR file changes:** NIP-34 already points at git (`clone`, `c`, `merge-base`). gittr used to skip that fetch so the PR page looked empty while ngit still showed the patch. The PR page now loads it via **`GET /api/git/diff`**. GitHub `pr-N` rows use `/api/github/proxy` `/pulls/{n}/files`. Codeberg/Gitea can pass **`pullNumber`**. Same `gitFetch` rate bucket as `/api/git/repo-files`.
- Smoke test: `curl -sS 'https://YOUR_DOMAIN/api/nostr/profile-repos?ownerPubkey=<hex>' | jq '.repos | length'`
- Owner **names** (vs short npub) come from kind **0**. `POST /api/nostr/profiles` scrapes profile relays, then falls back to the Primal cache HTTP index when websocket misses (same reason njump shows a name gittr used to show as `npub1…`). **Reading** kind 0 is a public REQ/HTTP fetch — Amber / NIP-46 is only needed to **publish** Profile Settings, not to show your name and picture. A hydrate-only remote-signer session must still load names. HTTP fills write the metadata cache **immediately** and broadcast `gittr:metadata-cache-updated` (same-tab `storage` events do not fire) so an Amber remount cannot discard a successful fetch. In-memory TTL is **60s** (not 30 minutes) so a new `lud16` is not pinned. Do **not** cache empty misses. Name fields: `display_name`, camelCase `displayName`, then `name` — the profile header uses that same order (`pickProfileDisplayName`). Kind-0 `nip05` / `picture` / `lud16` are used only when they are strings; a non-string `nip05` is dropped so `/apps` does not crash with `nip05.trim is not a function`. Kind-0 **pictures/banners** that are Blossom SHA-256 blobs try `blossom.primal.net` / `blossom.dreamith.to` / `image.nostr.build` when the published host 502s (e.g. `blossom.ditto.pub`). Kind-0 may also ship an inline `data:image/svg+xml` picture — the public profile page and header must show that the same way Explore does (not only `https` URLs). Lightning on the profile header is that same kind 0 — the client must refetch even when localStorage already has an address. Welcome / header show that kind-0 name, and fall back to a short `npub1…` when kind 0 has no name. Profile Settings Username is still kind-0 `name` only — do not prefill the truncated npub into the editable handle (credentials already show the npub). Logo/home from a profile URL uses the same urgent nav + 1.2s fallback as Code/Apps so the live 30617 catalog cannot starve the click for ~8s. Issue and pull-request authors use that same name (or a short `npub1…` when kind 0 has none). Someone with no profile photo gets `/logo.svg`, including on Nostr-only repos. A GitHub login on an imported issue stays the login.
- **Following** on `/{npub}`: kind 3 from relays, then `GET /api/nostr/contact-list?pubkey=<hex>` (Primal HTTP `contact_list`) when websocket relays have no event. Smoke: `curl -sS 'https://YOUR_DOMAIN/api/nostr/contact-list?pubkey=<hex>' | jq '.following'`
- **Zaps** on `/{npub}` (`ProfileZapActivity`): kind `9735` for `#p` (received) and `#P` (sent), merged with the local `gittr_zaps` ledger when the viewer is that profile. The list scrolls inside `max-h-36` (about four rows). “Show more” adds rows inside that same box — it must not grow the profile and push Repositories down.

---

## 2. Bridge user and build

**Warning:** run the bridge only as dedicated user **`git-nostr`**, not your personal account ([GIT_NOSTR_BRIDGE_SETUP.md](GIT_NOSTR_BRIDGE_SETUP.md)).

```bash
sudo useradd --create-home --shell /bin/bash git-nostr
sudo su - git-nostr
cd ~
git clone git@git.gittr.space:arbadacarbaYK/gittr.git
cd gittr/ui/gitnostr
make git-nostr-bridge
```

Create config (run `./bin/git-nostr-bridge` once, Ctrl+C after it starts), then edit `~/.config/git-nostr/git-nostr-bridge.json`:

```json
{
  "repositoryDir": "/home/git-nostr/git-nostr-repositories",
  "DbFile": "/home/git-nostr/.config/git-nostr/git-nostr-db.sqlite",
  "relays": ["wss://relay.damus.io", "wss://nos.lol"],
  "gitRepoOwners": []
}
```

Use **absolute paths**. `gitRepoOwners: []` watches all authors’ NIP-34 events; bare repos materialize only when `clone[]` includes `git.gittr.space`. Relays = same set as `NEXT_PUBLIC_NOSTR_RELAYS`.

---

## 3. SSH for Git

In `/etc/ssh/sshd_config`: `PubkeyAuthentication yes`; allow users `git-nostr` and/or `git`.

**Password login stays off.** `git` and `git-nostr` have a normal shell. The “only git, no shell” limit is on the public-key line the bridge writes. A password login would skip that. Put this in `/etc/ssh/sshd_config.d/50-gittr-git-auth.conf` (Debian/Ubuntu include that directory before the rest of `sshd_config`):

```
PasswordAuthentication no
KbdInteractiveAuthentication no

Match User git,git-nostr
    AuthorizedKeysFile /home/git-nostr/.ssh/authorized_keys
```

Do **not** set `KexAlgorithms` by hand. OpenSSH 9.0 and newer already prefer a hybrid post-quantum exchange (`sntrup761x25519`). OpenSSH 9.9 and 10 put `mlkem768x25519-sha256` first (ML-KEM-768 plus X25519). A short custom list on an older package drops the hybrid. Ubuntu 24.04’s OpenSSH 9.6 package has the NTRU hybrid and does not have ML-KEM until the OS moves to OpenSSH 9.9 or 10. Reload after editing: `sudo sshd -t && sudo systemctl reload ssh`.

**Important:** the bridge updates **`/home/git-nostr/.ssh/authorized_keys` only**. If you use `Match User git` with a **copy** at `/etc/ssh/git-authorized_keys`, keys go stale and clients get password prompts. Point `git` at the live file (the drop-in above does this for both `git` and `git-nostr`).

Or after deploy: `SSH_DEPLOY_KEY=~/.ssh/your_key ./scripts/ensure-sshd-git-live-authorized-keys.sh <host>`

```bash
sudo sshd -t && sudo systemctl reload ssh
```

Users add keys in **Settings → SSH Keys**. Details: [SSH_GIT_GUIDE.md](SSH_GIT_GUIDE.md).

---

## 4. systemd services

**Bridge** — `/etc/systemd/system/git-nostr-bridge.service`:

```ini
[Unit]
Description=Git-Nostr-Bridge
After=network.target

[Service]
Type=simple
User=git-nostr
WorkingDirectory=/home/git-nostr/gittr/ui/gitnostr
ExecStart=/home/git-nostr/gittr/ui/gitnostr/bin/git-nostr-bridge
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```

**Frontend** — prefer the checked-in unit [`infra/systemd/gittr-frontend.service`](../infra/systemd/gittr-frontend.service) (`WorkingDirectory=/opt/ngit/ui`, `npm start`). It sets **`MemoryHigh` / `MemoryMax`** and `NODE_OPTIONS=--max-old-space-size=…` so a runaway Next process is restarted before it wedges the host. On ~4 Gi boxes use lower caps (~1.4/1.8 Gi); on ~15 Gi production the checked-in unit uses **3 Gi / 4 Gi**.

**If the site feels frozen and APIs return `503` / Cloudflare `504`:** that is usually the frontend hitting **MemoryHigh** (cgroup throttle → `:3000` accept queue fills). Check `systemctl show gittr-frontend.service -p MemoryCurrent -p MemoryHigh -p ActiveState`. A restart recovers immediately. Often triggered by crawler storms of nested `?path=` loops — nginx 404s those; `isAbsurdRepoPath` + `src/proxy.ts` reject the rest. A separate trap is the **root README painted inside a folder**: relative links like `[App](kilombino-foo)` then nest under the open path and a browser crawler permutes every sibling folder (Kilombino `umbrel-store`, Nov 2026, ~45 req/s and `502` on `/api/git/repo-files`). `rootReadmeFillsOpenFolder` only fills that preview at the repo root. nginx `$gittr_sibling_nest` 404s two `kilombino-` segments in the URI or Referer before Next. Disk and `/tmp` were fine during that storm. Origin deny: `31.59.129.0/24` (`$gittr_deny_scanner`) after `31.59.129.193` spent 14 minutes spoofing Googlebot, Applebot, GPTBot, ClaudeBot, and other crawler labels while probing `.git` and env files. That /24 is one IPXO lease (Chunkserve, Poland), not a search engine. Meta **AI training** bots (`meta-externalagent`, `Meta-ExternalFetcher`) share a **global** nginx `limit_req` (~4 r/s, `infra/nginx/gittr-bot-limits.conf`) so volume gets 429 without banning Facebook **link previews** (`facebookexternalhit`) or Claude/GPT/TikTok. Do not `limit_req` HTML by Cloudflare IP — that 429s real users. Other durable mitigations: (1) lighter header GitHub issue/PR warm (TTL + open-only, 1 page) and (2) SSR/metadata Nostr pools without Damus auto-reconnect storms (`dontAutoReconnect` on server pools, lean production relay fallback). Do not raise memory caps alone — fix the load first.

**If header / repo tabs feel dead until the file list + README finish:** that is **main-thread Code-tab hydrate** (tree dates + ReactMarkdown), not a CSS overlay — and not the frontend MemoryHigh “site frozen” case above. README pauses parse on chrome `pointerdown`. Chrome clicks use an **urgent** `router.push` (not `startTransition`): Explore/Home/Issues live catalogs, Code hydrate, Apps/Pages, and profile `30617` / follow-count storms starve concurrent transitions, so the header looked dead until React was idle (or the 8s hard fallback). Hard `location.assign` on every leave used to freeze the tab ~10s (remount + bunker warm). Soft nav still hard-assigns after **8s** if another route truly stalled. **Home from those heavy pages** is the escape hatch: if the address bar is still the same page after **~1.2s**, it hard-loads `/`. That does **not** yank you home if you already reached `/` and then opened another repo (the old README/`replaceState` bounce). Leaving Explore also **cancels** the 120ms catalog flush so it cannot keep `setState`-ing after you clicked away. **Leaving a profile `/{npub}` for Apps** is the same class: follower kind-3 recounts (up to 400 events) plus live 30617 flushes used to make the Apps header look ignored until counts flipped off `…`. Pause those on pointerdown / `gittr:pause-heavy-catalog`, and use the **1.2s** hard fallback (not 8s). The avatar account menu must close before that soft push — Header stays mounted, so `preventDefault` on the item link used to leave the dropdown open on the next page (mobile nav already dismissed first). **Repo `generateMetadata` skips Nostr/SQLite on Flight (`RSC`) requests** so tab clicks are not blocked by SEO work — full metadata still runs for crawlers and hard loads. Amber warm stays **click-only** on Push/Star/Watch/Follow (`ensureRpcHealthy`); `ensureBootstrapped` never joins the bunker warm promise for browse. **Star**, Public/Private, Settings visibility, Refetch/forge tabs, Commits, Fork, and new Issue/PR all share **`resolveLiveRepoAnnouncement`** (`/api/nostr/profile-repos` on `PROFILE_REPOS_RELAYS`) so they see the same kind **30617** as file fetch. A foreign GRASP clone URL is expected (not gittr’s git host). Bridge `/api/nostr/repo/files` 404 when that host is not `git.gittr.space` is intended. README content must work for **local-only**, **Nostr/GRASP-only**, **external forge source**, and **gittr bridge** hosts — matrix in [FILE_FETCHING_INSIGHTS.md](FILE_FETCHING_INSIGHTS.md). Header Watch/Star/GitHub must not re-subscribe on every file-fetch persist (that flickered Star to “Looking up…”); `persistGithubSourceOnRepo` no-ops when `sourceUrl`/`clone` are unchanged. Folder README starts from the **first successful clone**, not after every remaining source finishes.

**If gittr sits on a spinner ~30s and the console shows `/api/github/proxy` 404 for issues/pulls:** the Chrome `load_time_data_deprecated.js` / `crbug/1173575` line is noise. The stall was Code-tab GitHub hydrate retrying a **deleted or private** mirror (issues + pulls, 3×) while `/api/github/proxy` waited on GitHub with no timeout — that occupied browser connections to gittr.space. Hydrate now probes `/repos/owner/repo` first, treats 404/410/451 as gone (no issue/PR follow-ups, no retry), header badge warm skips the pulls call when issues already failed, and the GitHub proxy aborts at 8s. `githubHydrateShouldRetry` in `repo-page-chrome.ts` is the unit-tested gate.

**If profile/homepage/repo Code throws React #418 while logged in:** `NostrContext` used to restore the pubkey from `localStorage` on the first client paint while SSR was logged out. `useLocalStorage` now starts from the SSR value and re-reads after mount. Session-dependent UI (Follow / Edit Profile / Watch / Fork / Star titles / owner badges) must still use a **mounted-gated** pubkey (`hydratedPubkey = mounted ? pubkey : null`) so first paint matches SSR — same pattern on `home-page-client.tsx`, `[entity]/page.tsx`, `[entity]/[repo]/layout-client.tsx`, and `RepoCodePage`.

**Deploy tempo:** `upload_to_hetzner.sh` already **rsync-deltas `ui/src`**. Wall-clock is dominated by a full remote `yarn build` on the live box (deploy sets `SITEMAP_SKIP_GITTR_PAGES=1` / `SITEMAP_SKIP_NOSTR=1`). Redundant per-file `scp` of `ui/src` paths was removed — rsync is enough. Always `git push origin` when deploying so GitHub matches Hetzner.

**Disk / lab / other VPS:** Lab SEO snapshot under `/opt/ngit/data/lab-snapshot/` is tiny (~KB–MB) and is **not** what fills the disk. Production disk is mostly **`/home/git-nostr/git-nostr-repositories`** (bare git). clawgames.app is a **different** Hetzner host.

**Public GRASP retention (important):** `git.gittr.space` hosts repos that were **created/pushed on gittr** (NIP-34 `clone[]` includes `git.gittr.space`). The bridge still *watches* public relays for events when `gitRepoOwners: []`, but it **must not** `git clone` every foreign GitHub/ngit announce onto disk. Opening someone else’s ngit/shakespeare clone in the UI uses **temp shallow fetch**, not a permanent mirror.

**Delete → bridge (must stay in sync):** Settings → Delete **awaits** Amber / NIP-07 / nsec signing a soft-deleted kind **30617** (`deleted:true`), publishes to relays, **and** `POST`s to `/api/nostr/repo/event` → bridge wipe. Amber **must** show a `sign_event` for that 30617 (and often a kind 5). Do **not** navigate away before you approve. My Repos heal popup only appears when hide-list ∩ a **newer live 30617** than `deletedAt` — leftover kind **30618** state, or an older live 30617 still on another relay, must not nag “sign again”. Profile-repos queries 30617 and 30618 as **separate** filters so state events cannot crowd tombstones out of `limit`.

**Local draft vs bridge host (read this once):**
- **Create / Import** write **browser only** (`gittr_repos`, `gittr_files__…`, overrides/IDB). No bare tree yet. Code tab prefers local when `hasUnpushedEdits` is set.
- **Bridge bare appears** when a 30617 with `clone[]` → `git.gittr.space` hits the bridge (Settings announce / Push announce), or when web Push / sync-from-source / clone API writes the tree. SSH never creates an empty bare by itself.
- So: editing before Push does **not** need a bridge copy. The empty bridge shell is only for “already announced on this GRASP, waiting for first objects.”

**Retention rules (do not guess):**
| State | Action |
|--------|--------|
| Soft-deleted 30617 (`deleted:true`) | Wipe disk + SQLite (UI posts to `/api/event`; ops: `prune-bridge-deleted-orphans.mjs`) |
| Empty bare (0 commits) + **live** 30617 | **Keep** — owner announced; first push may still come |
| Empty bare + **no** 30617 on relays + SQLite/HostedAt age ≥ **7 days** | Safe junk — announced once or relay-gone; never got objects. Ops prune OK |
| Has commits, no 30617 found | **Keep** — relay miss ≠ unused; may still be a real import/push |
| Flush / local tombstone only | Never wipe bridge |

SQLite `Repository.HostedAt` = first insert on this GRASP (`UpdatedAt` alone is “last event” and cannot age never-pushed shells). Backfilled from `UpdatedAt` on migrate.

**Ops prune — verified non-gittr mirrors (strict):** only remove a bare tree when **all** of these are true: (1) disk remotes have no `git.gittr.space`, (2) latest 30617 exists, (3) **none** of `clone` / `source` / `web` tags (nor content `sourceUrl`) mention `git.gittr.space`. If no 30617 is found → **keep** (uncertain). Gittr-native repos (e.g. `local-agent` with only a gittr clone, no GitHub) are kept via disk remote and/or clone tags. Never delete an owner’s tree just because `origin` still points at GitHub — imports often keep forge as origin while `clone[]` lists gittr.

**Clone ownership, refetch, and HTTPS push:** `POST /api/nostr/repo/clone` runs as the frontend user (root in production). It chowns the bare repo to `git-nostr` and sets `core.sharedRepository=all`. Without that, SSH accepts the key and `git ls-remote` works, but `git push` dies with `unable to create temporary object directory`. The clone endpoint creates the mirror once. A second call returns “already exists” and does not update commits. Refreshing forge history is `POST /api/nostr/repo/sync-from-source` (signed). `POST /api/nostr/repo/push` writes one new snapshot commit (author `gittr push`) and force-updates the branch; it does not stack onto imported history. HTTPS `git push` needs nginx to copy `/api/git/http-auth`’s `X-Gittr-Remote-User` into `REMOTE_USER` (`scripts/apply-git-https-auth-nginx.sh`). `$remote_user` stays empty, so `git-http-backend` returns an empty 403 on `git-receive-pack` after Nostr auth already passed. `www-data` must be in group `git-nostr`, and the bare repo must be group-writable, or the push gets past that 403 and then fails to unpack.

**Why duplicates existed (and future risk):** Old bridge watch-all did `git clone --bare` of foreign GitHub/ngit announces into each announcer’s hex folder (e.g. eight copies of `gnostr`). **Now:** `handleRepositoryEvent` only `git init --bare` when `clone[]` includes `git.gittr.space` (no foreign clone-on-announce). `POST /api/nostr/repo/clone` rejects other GRASP hosts. UI Create/Import stay browser-local until announce/Push. Push / sync-from-source write **one** path `{hex}/{repo}.git` for that owner — they do not spawn a second copy under another pubkey. Normalization that injects `git.gittr.space` into `clone[]` on gittr announce is intentional (marks “hosted here”), not a duplicate. Remaining residual risk: an empty shell left behind if someone later drops gittr from `clone[]` without a delete — ops prune above covers that when the live event no longer lists us.

Minimal example (adjust paths/user; keep memory caps on small VPS):

```ini
[Unit]
Description=gittr Frontend
After=network.target

[Service]
Type=simple
User=www-data
WorkingDirectory=/opt/ngit/ui
ExecStart=/usr/bin/npm start
Environment=NODE_ENV=production
Environment=NODE_OPTIONS=--max-old-space-size=3072
MemoryHigh=3G
MemoryMax=4G
OOMPolicy=stop
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now git-nostr-bridge gittr-frontend
sudo journalctl -u git-nostr-bridge -f   # expect "relay connected"
```

---

## 5. nginx and TLS

Start from repo examples (adjust hostnames):

- Main app + API: [`nginx.gittr.conf.example`](../nginx.gittr.conf.example) — rate limits, `proxy_pass` to `127.0.0.1:3000`, optional `location = /api/nostr/repo/file-content` for bulk fetches. NIP-05 `/.well-known/nostr.json` must leave the browser with **one** `Access-Control-Allow-Origin`. Next already sets it; nginx `add_header` on top of that makes iris.to strikethrough `relay@gittr.space`. Hide the upstream header first (see the example location).
- HTTPS git smart HTTP: proxy `git.yourdomain` → bridge **:8080** (see example in that file).
- Pages: [`infra/nsite-gateway/nginx-pages.gittr.space.conf.example`](../infra/nsite-gateway/nginx-pages.gittr.space.conf.example) + [infra/nsite-gateway/README.md](../infra/nsite-gateway/README.md). Deploy gateway: `./scripts/deploy-nsite-gateway.sh <ssh-host>`.

```bash
sudo ln -s /etc/nginx/sites-available/gittr /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d your.domain -d git.your.domain
```

Optional rate-limit exemptions in `ui/.env.local`: `GITTR_RATE_LIMIT_EXEMPT_PUBKEYS`, `GITTR_RATE_LIMIT_EXEMPT_IPS` (restart frontend after change). These skip **Next.js** push limits only. Forge raw fetches on `/api/git/file-content` still have no IP bucket; the **shallow-clone fallback** (self-hosted HTTPS when Gitea-style `/raw/` fails) uses the same `gitFetch` bucket as `/api/git/repo-files`. Large forge **Refetch → Push** must use bridge `sync-from-source` instead of hundreds of file-content GETs (see [FILE_FETCHING_INSIGHTS.md](FILE_FETCHING_INSIGHTS.md)). Public `file-content` prefers GitHub **raw** unless the browser sent a user `githubToken` (platform token alone must not force REST and secondary 429s).

**Typical env (also in `.env.example`):**

```
NEXT_PUBLIC_DOMAIN=your.domain
NEXT_PUBLIC_GIT_SSH_BASE=your.domain
NEXT_PUBLIC_SITE_URL=https://your.domain
NEXT_PUBLIC_GIT_SERVER_URL=https://git.your.domain
NEXT_PUBLIC_GITTR_PAGES_URL=https://pages.your.domain
```

**Repo page UI:** Default is the next look (kind-0 banner + identity hero on every `[entity]/[repo]/*` tab, including Settings). Same Code/APIs/forms for all entities. Rollback: `NEXT_PUBLIC_REPO_UI=classic` and rebuild. Legacy `…/next` URLs redirect to the Code page. Repo tabs (Code, Issues, Settings, …) use client-side Next.js navigation so the shared layout chrome stays mounted and does not re-fetch header Nostr/GitHub data on every tab click.

`NEXT_PUBLIC_GIT_SERVER_URL` may be the **host only** (e.g. `https://git.gittr.space`). Announcements must still publish **full** clone URLs (`https://git…/<npub>/<repo>.git`). The UI expands host-only values in `buildUnsignedRepositoryEvent`; do not hand-publish bare hosts into kind 30617. On **My Repositories**, owners with only unusable clones (host-only / localhost) see a **Please republish** badge and can batch-republish (one Push + signatures per repo; nsec / NIP-07 / remote signer). Long My Repos / Refetch / Push messages use in-app `appAlert` / `appConfirm` (`ui/src/components/ui/app-dialog.ts`) so the panel grows with the text; the overlay may scroll if the viewport is shorter than the copy. Do not go back to native `window.alert`/`confirm` for those — browsers cap height and clip the message.

**Import & push (one step):** the new-repo checkbox copies the forge tip onto the git server *before* it builds or signs the kind 30617 announcement. The copy is authorized with a kind 24242 challenge, not with the announcement (that event does not exist yet). The earliest-commit (`r` / `euc`) tag is read after the copy, so the first announcement is one other Nostr git apps accept. The first signature of that push drops the page-load bunker sockets and dials Amber again; a socket left open from page load used to sign in the background with no phone prompt, and the announcement went out with no `euc` tag.

**Amber / NIP-46 Push:** a full reload used to open the Code tab's relays in the same moment as Amber's bunker dial, so every bunker socket landed closed and Push failed until a later retry (`Could not open any bunker relay`, statuses `missing` / `3`). Closed page relays also reconnect on their own; gittr now removes those too and keeps the page relays down until the signing dial finishes, instead of putting them back between the warm-up and the signature request (that restore aborted the next dial: Chrome `WebSocket is closed before the connection is established`, then every bunker relay status 3). While a saved Amber session exists, the main relay pool stays empty until that first bunker socket opens. A 12-second timer opens the page relays only when Amber's own signer pool is not still dialing (a sign in progress keeps them closed). A reload that remounts the page revives that same signer instead of leaving its private relay connection shut, which used to make every bunker relay look `missing`. A page-load warm that opens nothing must not release that hold early: doing so connected ~21 Code-tab relays in the same turn as Push, and every bunker socket closed (`nos.lol` / `directory.yabu.me` at readyState 3, the rest `missing`). The quiet retry then starts at `relay.gittr.space` and the relays that signer actually has open, not at an extra default that refuses the handshake. Amber's phone listens on its signer defaults (`bucket.coracle.social`, `nrs.primal.net`, `relay.nip46.com`, `auth.nostr1.com`) plus the account relays it shows as connected (`relay.primal.net`, `theforest.nostr1.com`, `relay.ditto.pub`, `relay.damus.io`, and `relay.gittr.space` when the user added it). `nos.lol`, `nostr.oxtr.dev`, and `directory.yabu.me` stay off the first dial — those sockets do not open. A new login QR uses those five signer relays (`relay.gittr.space`, bucket, `nrs.primal.net`, `relay.primal.net`, `relay.nip46.com`), not the old profile indexers. A NIP-07 extension's own `getRelays()` list is merged into the repo announcement the same way, and those dead hosts are left out. An old Amber login link is still dialed, and the current Amber relays are added beside it so the phone does not have to be paired again. Before the signature request, gittr opens every live relay in the Amber bunker link (one at a time, keeping custom URI relays like `wss://nostr.mom` ahead of non-URI extras and skipping `BUNKER_RELAYS_SIGN_SKIP` once at least one bunker socket is open) and publishes **one** freshly timestamped NIP-04 `sign_event` to all of them. When those bunker sockets are already open, `coverAmberUriRelays` reuses them without tearing down the main page pool again (so `30618` right after `30617` signs immediately), and `openDirectRelay` backs off 1.5s / 1.0s inside `catch` when the browser aborts an in-flight WebSocket (`elapsed < BUNKER_INSTANT_ABORT_MS`) so a reload cannot trigger a zero-ms retry storm. Response listeners filter on `kinds: [24133], "#p": [session.clientPubkey]` only (modern Amber signs with a per-connection `localKey` where `remotePubkey` ≠ `userPubkey`) and never reset `directPool` after `acked: true`. If Amber shows `invalid: ephemeral event expired` right after approving `30617`, a `strfry` relay rejected Amber’s outgoing `24133` reply (phone clock >60s behind UTC or stale per-app relays): Amber freezes `application.relays` when an app is first paired, so adding `wss://relay.gittr.space` in Amber’s global settings later does not update an old pairing — turn on automatic phone time and mint a **fresh `bunker://` string** in Amber. The page-load warm only listens on the first open bunker socket. gittr adds the other open bunker relays to that same listener instead of replacing it, and if the relay already accepted the request it keeps waiting while it opens the ones it missed. Replacing the listener used to drop Amber's answer: the page timed out, then decrypted the signature with nobody left waiting. A log of `Published via direct pool { acked: true }` with overlap on a single relay used to mean Amber never saw it — that path must not return. If Amber still never pops after `Amber bunker relays covered` and that log’s `open` list is not empty, the phone did not decrypt the RPC (unlock Amber, turn off Orbot or any VPN). An empty `open` list (`Amber bunker relays still closed after cover`) means this browser never reached a bunker relay. Two handshakes that die before they open (`openDirectRelay` error `undefined`, every relay `missing`, page pool already empty) stop the browser dial. Push then sends the same encrypted kind 24133 through `POST /api/nostr/nip46-exchange`; the server opens Amber's relays and returns the reply. The phone key stays on the phone. NIP-07 still signs only when no Amber session is stored. A popup that says the repository is already on Nostr, and relays have not echoed yet, means both events were published — do not push again. Do not send a second envelope (that makes Amber prompt twice). Do not change clone/source/upload paths to “fix” signer timeouts — see [NIP46_REMOTE_SIGNER_INTEGRATION.md](NIP46_REMOTE_SIGNER_INTEGRATION.md) notes 10g, 13, and 14. **Push Manifest** (Nostr Pages) uses the same `resolveNostrSigner` path as Push to Nostr — Amber can sign kind 24242. A 401 “Auth token not valid for this server” is a **Blossom host mismatch** (kind 24242 `server` tag vs the proxy PUT), not a failed Amber sign: browser and API must share `NEXT_PUBLIC_GITTR_PAGES_BLOSSOM_URL` (default `https://blossom.gittr.space`; Next only inlines that env when the key is a static `process.env.…` read). NIP-07-only from a different extension can still 401 as the wrong pubkey. A **400** on `POST /api/gittr-pages/blossom-proxy-upload` after “Preparing hundreds of paths” usually meant the **gittr** monorepo was packing `ui/` into the Page; manifests skip `ui/`, `android-app/`, `infra/`, `scripts/`, `node_modules`, and nested `dist`/`.next`. Helper-tools (small site next to `index.html`) is unchanged. Required for a live page: root `index.html` + **Push Manifest**. The **gittr** repo root `index.html` is the platform docs hub (clickable map); **gittr-helper-tools** root `index.html` is the client-cookbook Page. Code-tab HTML preview cannot use a GitHub `<base href>` (`base-uri 'self'`); relative CSS/images go through `GET /api/gittr-pages/preview-asset`. Named Pages on a profile match `{pubkeyB36}{dTag}.pages.gittr.space`, not only `npub1…` hosts. Profile/`/pages` load `GET /api/gittr-pages/status-sites` from the live gateway dump with `cache: 'no-store'` (Next Data Cache cannot store `manifests.json` once it exceeds 2MB and used to freeze on an old snapshot). After Push Manifest, `GET /api/gittr-pages/ingest` tells the gateway to fetch that replaceable from `wss://relay.gittr.space` so Links and the profile do not wait for a 10-minute public-relay pass. Site HTML is `must-revalidate` (ETag = blob sha256). Optional: README pagelink, custom site name (1–13 chars in the public URL; saving it does not need a git push). `conference-loop` shortens to `conference-lo` unless you pick a shorter name. Names starting with `gittr` are reserved so other people cannot squat the product hostname; the platform npub (`npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc`) is exempt and can save `gittr` / `gittr-helper`. Manifest uploads include `.ts` / `.tsx` as `text/plain` so snippet cookbooks (e.g. gittr-helper-tools) can ship source next to `index.html`.

**Push clone mirrors:** hosts from `GRASP_SERVERS_FOR_PUSHING` (env relays) plus the owner’s kind **10317** preferred GRASP list, merged host-deduped via `mergeGraspHostsForPush`. A 10317 fetch that times out while Amber has the page relays paused uses the last list this browser loaded (`gittr_grasp_list_cache`), not the env defaults pretending to be the user’s list — that mistake published `https://relay.gittr.space/…` as a clone URL. `relay.gittr.space` is not a clone host, including when the owner saved it on kind 10317 — git files stay on `git.gittr.space`. Exclusions in `GRASP_DOMAINS_EXCLUDED_FROM_PUSHING` (e.g. `relay.gittr.space`, `git-01.uid.ovh`, `git.jb55.com`, `ngit-relay.nostrver.se` while unreachable) never get auto `clone` tags or sync waits — they stay in `KNOWN_GRASP_DOMAINS` for reading other people’s events. The sidebar **Source** label prefers `NEXT_PUBLIC_GIT_SERVER_URL` / `git.gittr.space` only for **Nostr-only** repos when that host is on the announcement’s `clone` tags (so a gittr Push is not shown as ngit). Repos with a GitHub/GitLab/Codeberg `source` keep that forge as Source; Nostr Backups lists the 30617 `clone[]` hosts plus that source and must not shrink to GitHub-only (or to inferred GRASP) when the file tree arrives. **has files** is a per-host `git ls-remote` badge (`GET /api/git/clone-heads`), not the Code-tab fetch winner — a gittr Push remote still badges when the bridge has refs. After a local cache flush, the Code page re-reads those tags from the live 30617 (including GitHub `source`) and writes event id / `syncedFromNostr` so **My Repositories** does not mark published repos as Local.

**Repo Links (docs section → 30617):** Simple rules — (1) Import/batch/refetch: GitHub `homepage` → docs link if present, else nothing. (2) Settings: user can add more docs links anytime; all show under Repository Links. (3) Nostr Pages: add a docs link when the gateway lists the site, or immediately after a successful **Push Manifest** in this session (ingest + live subscribe on `relay.gittr.space`). Do not invent a host from owner+d-tag alone before publish. The **Site name** you Save is the public `d` tag (1–13 chars); matching uses that name plus the truncated repo slug (and, for the platform npub, published defaults `gittr-docu` / `gittr-snips` plus older aliases). The About → Links row is labeled `Nostr Pages · {name}`. The live URL belongs there — not a second Live site / Directory strip under Code-tab Push. Prefer the saved/public name when the gateway still lists an old truncated host. Code-tab HTML preview grows with the file (srcDoc postMessage); do not cap it at `70vh`/`90vh`. (4) Push publishes whatever is in `repo.links`. Never invent `owner.github.io` or `*.pages.gittr.space`. (5) NIP-34 `web` browse URLs from other forges (e.g. `gitworkshop.dev/…/relay…/repo`, plain `github.com/owner/repo`, GitLab/Codeberg repo pages) are **not** shown as Documentation; Iris `git.iris.to` remains labeled **Iris Git**. Real Pages hosts (`*.github.io`, `*.gitlab.io`) still qualify. Logo URLs are not published in `web`.

**Repo About (Settings → Description):** Owner text is authoritative. Saving Settings writes localStorage, publishes kind **30617** `description`, and notifies the Code page (`gittr:repos-updated`). **Refetch from GitHub** copies GitHub’s repo `description` (the operator gittr hub uses “Decentralized and discoverable Nostr gits, apps and pages”). A leftover “Host your Git repositories…” blurb from old GitHub/30617 cache is mapped to that line so refetch cannot restore it. GitHub mirror hydrate must not replace a non-placeholder About (stars/forks/activity still sync). See [FILE_FETCHING_INSIGHTS.md](FILE_FETCHING_INSIGHTS.md).

**Folder uploads respect .gitignore:** the repo Upload page filters staged files against (1) every existing `.gitignore` already in the browser for that repo (local overrides / IndexedDB drafts) and (2) every `.gitignore` in the uploaded tree (root + nested). Same path: the **uploaded** `.gitignore` wins. Supports `!` negation, `**`, dir patterns; always drops `.git/` internals. Filtering runs before FileReader / IndexedDB so ignored junk never lands in either storage. `.gitignore` files themselves are kept. Logic + tests: `ui/src/lib/repos/gitignore-upload-filter.ts`, `load-existing-gitignores.ts`.

**gittr-mcp:** filter/CORS/`uploadpack` fixes on the git vhost apply to MCP users automatically when they clone that host. MCP **code** updates need `git pull` or a new `.mcpb` — see [gittr-mcp README](https://github.com/arbadacarbaYK/gittr-mcp#do-mcp-users-get-gittrs-filter--cors-server-fixes). Agents that announce Apps or Pages should be on current gittr-mcp: NIP-82 now copies `zapstore.yaml` `images:`, and Pages `d` tags clip to 1–13 characters like the website.

---

## 6. Optional: Telegram

Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID` in `.env.local`, then:

```bash
cd ui && node configure-webhook.js your.domain
curl https://your.domain/api/telegram/webhook-status
```

See [PRODUCTION_TELEGRAM_SETUP.md](PRODUCTION_TELEGRAM_SETUP.md).

---

## 7. Verify

```bash
sudo systemctl status gittr-frontend git-nostr-bridge
curl -sI https://your.domain | head -1
```

- Open the site, log in (NIP-07, Amber/NIP-46, or nsec), import or create a repo.
- **Settings → Security** must match the login: remote signer is not NIP-07 (`window.nostr` is the Amber adapter). Encryption on that page is for a stored nsec or Account payment secrets, not the phone key.
- Footer → **Legal** (`/legal`) — non-commercial Nostr client disclaimer; blacklist contact `info@gittr.space`. No personal operator details.
- Bulk `/import` and single `/new` Option 1 are local-only by default. Optional **Also push to Nostr** (next to the import button) publishes each newly imported repo (NIP-34). A batch is usually two signature prompts per repo — warn the user before a long list. The git copy is limited to **5 per minute per pubkey** (`checkPushPerPubkey` on `sync-from-source`). For a forge import, that copy runs **before** kind **30617** is published, and Push waits and retries the limit during the copy. If the copy still has no commits, nothing is announced, so the bridge does not keep an empty bare repo while the Code tab still reads GitHub. Local edits still announce the empty shell first, then HTTP-push the bytes — copying those bytes first would make the bridge fetch the forge tip over the edits. Single-repo URL auto-import never auto-pushes. **Also push to Nostr** on Create (`/new`) and bulk import warms the signer before the file gather, the same way the repo page Push button does, and pauses the page relays even when bunker sockets already look open. A Primal login (nostrconnect QR) must reach `wss://relay.primal.net` and `wss://relay.nip46.com` — those used to be left out of the 5 QR slots, so the request was delivered to relays the phone was not watching. Primal reads NIP-44 on those relays; Amber’s bunker link still reads NIP-04 on the rest, so each phone gets one copy. If the announcement lands before the git copy, the Code tab can still show files from the GitHub `source` while **Nostr Backups** say **no files** (empty bare repo on `git.gittr.space`). The next Push replaces that empty mirror with a fresh clone of the forge.
- `git ls-remote git@your.domain:<npub-or-hex>/<repo>.git` (with your key).
- Push from UI once; check bridge logs for repository events.

Import fails with “>4 MB”: Next API body limit — trim large binaries in the import. See README.

**Security audit (Dependencies tab):** the user-facing audit UI is gated behind `NEXT_PUBLIC_SECURITY_AUDIT_UI=1`. `/api/security/audit` is always on. Confirmed = lockfile-pinned version in range (not range-min); bot alerts use `eligibleCveAdvisories` (confirmed + direct + CRITICAL/HIGH). Private DM copy: `cve-issue-format.ts` (never published as kind 1621).

**Notifications (kind 30078):** Settings → Notifications → Save publishes kind **30078** `d=gittr/notifications` with all channel + event toggles (multi-browser). Telegram User ID registers via `POST /api/notifications/consent` into **server-only** `data/notifications-consent.json` (not on relays). Recipient DMs go through `POST /api/notifications/deliver` (looks up the **recipient’s** consent — not the actor’s localStorage). The public send routes (`/api/notifications/send-telegram`, `send-telegram-channel`, `send`, and `test`) do not call Telegram or the platform Nostr key; `test` is 404 in production and locally unless `NOTIFICATIONS_TEST_ENABLED=1`. Channel posts run only after a bounty payment succeeds on the server. Telegram sends require Bot API JSON `ok: true` and log/return `messageId`; clearing the `@gittrupdatebot` chat removes old DMs from Telegram history. Legacy `d=gittr/security-cve` is still hydrated. **CVE bot (live):** daily `gittr-cve-bot.timer` with **`CVE_BOT_ENABLED=1`** in `/etc/default/gittr-cve-bot` scans opted-in owners and DMs each new eligible finding (never a public Issues entry). Opted-in = `events.security_cve` on 30078. Scans **owned** 30617 repos only (not watched/starred); fork/import if you want another project covered. **Same opt-in** also DMs HIGH/CRITICAL early warnings from the public [Vulnerability Spoiler Alert](https://vulnerabilityspoileralert.com/feed.xml) RSS when a direct dep looks related (DM-only, **not** on Dependencies / no auto-issue). Feed down → log + OSV path continues. **Private notice links** use `https://gittr.space/npub1…/reponame/dependencies` (`buildCveDependenciesUrl`) — never hex pubkeys in the path; DM copy uses the human repo name only. **Freshness:** bot only alerts when gittr bridge tip **equals** Nostr kind **30618** HEAD tip; no tip or tip mismatch → skip. Users should **sync from source (if GitHub/forge moved) + Push** so the announcement matches the mirror — browser-only refetch without Push does not fix mismatch. **Dedup:** one alert per `owner|repo|advisory|package` forever after successful send (Refetch/Push does not re-spam); spoiler keys are separate (`spoiler:guid`). Help: `/help#security-alerts`.

**Server-only runtime data (`/opt/ngit/data`):** these JSON files are written by the live server / CVE bot and must **never** be uploaded from a laptop (local is always older or empty). `./upload_to_hetzner.sh` may `mkdir -p` the directory only — never `rsync`/`scp`/`--delete` into it — and aborts if consent/dedup/pending fingerprints change mid-deploy. Also never overwrite `/etc/default/gittr-cve-bot` from a laptop (live `CVE_BOT_ENABLED` + absolute paths). Same for **`/opt/ngit/ui/data/nostr-seo-repos-snapshot.json`** (Explore/sitemap starter) — that file is current only on Hetzner; a laptop copy is missing or stale.

| File | Purpose |
|------|---------|
| `/opt/ngit/data/notifications-consent.json` | Who subscribed + Telegram IDs (`NOTIFICATIONS_CONSENT_PATH`) |
| `/opt/ngit/data/cve-bot-dedup.json` | Who already got which advisory (`CVE_BOT_DEDUP_PATH`) |
| `/opt/ngit/data/cve-bot-pending.json` | Leftover queue if ENABLED was off (`CVE_BOT_PENDING_PATH`) |
| `/opt/ngit/data/cve-spoiler-dedup.json` | Spoiler RSS early-warning dedup (`CVE_SPOILER_DEDUP_PATH`) |
| `/opt/ngit/data/cve-consent.json` | Legacy name — prefer notifications-consent |
| `/opt/ngit/data/lab-snapshot/index.html` | Scrubbed security-lab dashboard HTML for `/lab` — push with `./scripts/push-lab-snapshot.sh` (not via full deploy). Served via `/api/lab/snapshot` with sanitizer that keeps **inline** map scripts + JSON data, strips external `script src`, blocks `connect-src`, iframe `sandbox="allow-scripts"` (no same-origin). Injected height `postMessage` + ResizeObserver so the frame grows with content (no inner scrollbar; gittr page is the only scroller). Sanitizer strips snapshot `resize→fitCamera` and the parent only grows the iframe so auto-height cannot reset map zoom. |
| `/opt/ngit/data/lab-snapshot/nostr-seo-repos-snapshot.json` | Server-only copy of the daily SEO repo index (same bytes as `/opt/ngit/ui/data/nostr-seo-repos-snapshot.json`). Updated by `gittr-seo-repo-index-refresh.service` `ExecStartPost` for lab agents — not a public gittr API. |

Gitignore covers `data/` and those filenames. Back up this tree with bridge secrets; restore only intentionally.

**CVE bot — live production:** `/etc/default/gittr-cve-bot` must have **`CVE_BOT_ENABLED=1`** (see `infra/systemd/gittr-cve-bot.defaults.example` — copy once on the server, never overwrite from deploy). Daily timer runs `npx tsx scripts/cve-bot.mts` with that env. Opt-ins come from relay kind 30078 **and** `notifications-consent.json` (`events.security_cve`). Scans only succeed when the repo has **bridge files on gittr**; if kind **30618** HEAD ≠ bridge tip, that repo is skipped. New eligible findings → private DM immediately (Dependencies-tab URL, never kind 1621). If ENABLED is accidentally off, candidates queue to `cve-bot-pending.json` instead; optional one-shot drain:

```bash
# on Hetzner — temporary flag only, then clear it
echo 'CVE_BOT_SEND_PENDING=1' >> /etc/default/gittr-cve-bot
systemctl start gittr-cve-bot.service
# wait for finish; journalctl -u gittr-cve-bot -n 80
sed -i '/^CVE_BOT_SEND_PENDING=/d' /etc/default/gittr-cve-bot
```

**Re-alert / anti-spam:** each finding is keyed `owner|repo|advisoryId|packageName` in **`cve-bot-dedup.json`**. After a successful DM, that key is **permanent** — Refetch/Push and the next daily run do **not** re-DM the same vulnerability. A **new** advisory or a **different** package gets one new alert. Spoiler early warnings use a separate key in **`cve-spoiler-dedup.json`**. Tip mismatch → skip (no nagging on unsynced mirrors). Keep **`CVE_BOT_ENABLED=1`** on production. Node needs `ws` WebSocket polyfill in the bot (already wired). Logs: `journalctl -u gittr-cve-bot -n 100`.

**Incident evidence (30–31 Dec 2026):** public IOC / hash write-up, ban/mute tick list, and Noderunners overlap notes are in [INCIDENT-2026-12-30.md](INCIDENT-2026-12-30.md). Raw artifacts stay in root-only `/root/incident-20270101-quarantine/` on the Hetzner host — do not copy that tree into the repo or onto a laptop.

**Nginx canary & exploit probe watcher (`gittr-canary-watch.service`):** zero-dependency Python daemon (`infra/security/gittr-canary-watch.py`, unit `infra/systemd/gittr-canary-watch.service`) running sandboxed via `DynamicUser=yes` + `SupplementaryGroups=adm` (read-only access to `/var/log/nginx/access.log`). Sends rate-limited Telegram alerts to the **private** operator chat configured in root-only `/etc/default/gittr-canary-watch` (`CANARY_TELEGRAM_BOT_TOKEN`, `CANARY_TELEGRAM_CHAT_ID`; never the public channel) on backdoor/ARTEX canary paths (`/__sh_*`, `/zzprobe`, `/rx8899`), `/api/*` shell-injection/secret-exfil probes, high-signal secret paths (`/.ssh/authorized_keys`, `/opt/ngit`, `/root/.secrets`), and multi-category recon sweeps (≥ 3 distinct probe buckets such as `/.env*`, `/.git/config`, `/wp-login.php` from one IP within 10 minutes — filtering out single-shot drive-by `/.env` bots). Dry-run replay: `python3 infra/security/gittr-canary-watch.py --replay /var/log/nginx/access.log`. Logs: `journalctl -u gittr-canary-watch -n 50`.

**Pyramid / relay.gittr.space:** add **`30078`** to production `open_kinds_spec` (see pyramid `FORGE.md` / Settings UI), then `systemctl restart pyramid` — otherwise non-members cannot publish prefs to the forge relay. Help: `/help#security-alerts`. The HTTPS dashboard is Pyramid’s Tailwind UI; if `https://relay.gittr.space/` looks like unstyled 1990s HTML, `/static/styles.css` was not embedded — rebuild with Tailwind (`easy.sh` / `just build`), see [GRASP_RELAY_SETUP.md](GRASP_RELAY_SETUP.md). If **login** with Amber/bunker does nothing after CSS is present, the signer panel is off-screen — rebuild Pyramid with `disableOverflowFix: true` (same doc).

**Non-GitHub import (`/new` Option 1):** GitLab / Codeberg / Gitea / self-hosted HTTPS or `git@` URLs go to **`POST /api/import-git`** (server `git clone --depth 1`). GitHub uses **`POST /api/import`**. **Nostr-only** repos: paste `npub…/repo`, a `gittr.space/npub…/repo` page URL (rewritten to `git.gittr.space`), or a GRASP clone URL — also `/api/import-git`. The **Fork** button (`/new?fork=npub/repo`) uses the same import path (forge `source` first, else `clone[]` / inferred GRASP), not empty-create. Bulk **`/import`** remains **GitHub-only** (list + multi-select); other forges and nostr-only must use Option 1 (or Fork) one repo at a time. After a successful import the page opens the new repo (README lives on the Code tab — do not dump it under Options 1–3). After import, **Push** defers to the bridge cloning the `source` URL for any cloneable HTTPS/git@ remote (not only github.com / gitlab.com / codeberg.org), so metadata-only imports do not publish empty bare repos.

---

## Troubleshooting

| Symptom | Check |
|---------|--------|
| UI down / slow then 504 | Check `next-server` RSS (`ps -o rss,etime -C next-server`). Memory over **MemoryHigh** (3 Gi) throttles accept() → Cloudflare **504**. Restart: `systemctl restart gittr-frontend`. Common trigger: crawler storms of nested `?path=nips/…/nips/…/nips` (and `src`/`docs`/`contributions` loops), often **Meta `meta-externalagent`** with `%2F`-encoded slashes. The same trap is a file used as a folder (`chapter.asciidoc/other.asciidoc`, `README.md/images/…`), which hit **lnbook** and pinned every page at multi-second waits. nginx 404s those via `$request_uri` (not 429 — crawlers retry 429): the `nips/…/nips/…/nips` rule plus `\.(asciidoc\|adoc\|md\|markdown)(%2F\|/)`. App: `isAbsurdRepoPath` + `src/proxy.ts`. `robots.txt` Disallow for `meta-externalagent`. Not caused by lab snapshot/`cp` of SEO JSON. |
| UI down | `journalctl -u gittr-frontend -n 100`, `WorkingDirectory`, `.env.local`, `yarn build` |
| Bridge no relays | `relays` in JSON vs `.env.local`; `journalctl -u git-nostr-bridge` |
| `git` asks for password | Key in Settings → SSH Keys; `authorized_keys` path for `git@`; [SSH_GIT_GUIDE.md](SSH_GIT_GUIDE.md) |
| Paywall on `git push` | Pay invoice in UI; owner LNbits/Blink in Settings → Account; [NIPS_AND_EVENT_KINDS.md](NIPS_AND_EVENT_KINDS.md) |
| Repo zap missing on another Nostr app | A signed-in owner-only zap tags the announcement (`30617:<owner>:<name>`). A visitor who is not signed in can still pay a plain invoice; that payment has no public receipt. The Donate button at the bottom of the page uses the same rule. Details in [NIPS_AND_EVENT_KINDS.md](NIPS_AND_EVENT_KINDS.md). |
| Empty Code tab (GRASP) | [FILE_FETCHING_INSIGHTS.md](FILE_FETCHING_INSIGHTS.md), `POST /api/nostr/repo/clone` |
| Empty Code tab but console shows files fetched (`Keeping local tree`) | Apply-gate treated leftover cache + guessed `main` as a different branch. Git HEAD (any name) must paint unless you picked another branch. See FILE_FETCHING_INSIGHTS “Which tree” |
| Empty Code tab (home Freebox / NAS `clone[]`) | Same doc — `repo-files` runs on the **app host**; hostname must resolve/reach from Hetzner (LAN-only remotes stay empty until a public clone is published) |
| Pages 502 on upload | nginx `proxy_read_timeout` on `/api/`; Blossom URL in env |
| Mass `/api/*` 502 during deploy | Expected while `systemctl restart gittr-frontend` — nginx `Connection refused` to `:3000`. Avoid overlapping deploys; officecli-style “everything 502 then 429” often coincides with a restart + crawler storms on absurd nested `?path=` URLs (fixed by `isAbsurdRepoPath` + no root-README under nested folders — see [FILE_FETCHING_INSIGHTS.md](FILE_FETCHING_INSIGHTS.md)) |

---

## Docker (alternative)

Bridge-only in Docker: [GIT_NOSTR_BRIDGE_SETUP.md](GIT_NOSTR_BRIDGE_SETUP.md) — `ui/gitnostr/Dockerfile`, `docker compose`. Go install on the host not required for that path.

---

## Updates

```bash
cd /opt/gittr && git pull
cd ui && yarn install && yarn build
sudo systemctl restart gittr-frontend
# bridge: as git-nostr — pull, make, restart git-nostr-bridge
```

Backups: `git-nostr-bridge.json`, `git-nostr-db.sqlite`, `git-nostr-repositories/`, `ui/.env.local`, and **`/opt/ngit/data/`** (notification consent + CVE bot pending/dedup — server-owned, never overwrite from laptop deploy).
