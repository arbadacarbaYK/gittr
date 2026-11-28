# File fetching

How the **Code tab** gets a file tree and file bytes.

![Where Code-tab files come from](file-fetch.gif)

The picture is the **map**: who can hold the bytes, and which tools talk to which host. The **timeline** of one Code-tab open is the flowchart below.

Interactive map (optional): [file-fetch.netdraw.json](file-fetch.netdraw.json) · still frame [file-fetch.png](file-fetch.png).

This page is Code-tab loading. The **Insights** tab is a different screen: it uses the same tree (`fileCount` / `gittr_files`) plus issue/PR stores, commit cache, live star count, and (when a GitHub upstream is known) languages and commit totals.

Implementation:

- `ui/src/lib/utils/git-source-fetcher.ts` — classify clones, list trees, GRASP / self-hosted shallow clone
- `ui/src/components/repo/RepoCodePage.tsx` — Code tab orchestration
- `ui/src/pages/api/nostr/repo/files.ts`, `file-content.ts`, `clone.ts`, `tree-last-commits.ts`, `sync-from-source.ts`
- `ui/src/pages/api/git/repo-files.ts`, `file-content.ts` — server-side `git clone` / `git show`
- `ui/src/lib/git/bare-repo-tree-last-commits.ts` — last-commit dates on the Code file list
- `ui/src/lib/utils/filter-display-clone-urls.ts` — sidebar clone list (forge `source` plus every 30617 `clone[]` host) and `cloneUrlLiveHint` (per-host `git ls-remote` via `/api/git/clone-heads`, not the Code-tab fetch winner)
- `ui/src/lib/security/private-network-host.ts` — gittr.space never dials LAN / Tailscale / `.local` as relays or clones (Chrome local-network permission)

## Timeline (Code tab)

Two different “newest”s:

| Layer | What wins |
| --- | --- |
| **Is this repo live?** | The latest kind **30617**. If that event is soft-deleted, file fetch stops and the repo is deleted. A newer live 30617 beats an older deleted one. Kind **30618** (state / SHAs) never brings a deleted repo back. |
| **Which clone URLs in the sidebar?** | **Union** of `clone[]` tags across 30617 snapshots for this `d` tag. Latest-wins still applies to About, live-or-deleted, and relays. |
| **Which file tree?** | If the live announcement has a forge **`source`** (GitHub, GitLab, Codeberg, …) and you have no unpushed drafts, that **forge tip** is the tree — including files removed upstream. Only when there is no forge, or the forge fetch fails, do remaining `clone[]` hosts race: **first non-empty listing**. gittr does not compare commit SHAs across `git.gittr.space` vs ngit vs GitHub. |

**Bridge already has files, GitHub (or another `source`) is newer:** the old tree can show for a moment from this browser. Then the forge listing is fetched and **replaces** it. Push with no local edits runs `sync-from-source` so the bridge bare repo catches up, then 30618 announces those SHAs. Unpushed Upload/edits stay on top until you Push.

```mermaid
flowchart TD
  open[Open Code tab] --> cache[Show this browser's tree if any]
  cache --> nostr[Ask relays for kind 30617]
  nostr --> live{Latest 30617 is live}
  live -->|soft-deleted| gone[Stop — repo is deleted]
  live -->|yes| tags[union clone tags from every 30617 plus latest source]
  tags --> drafts{Unpushed local edits}
  drafts -->|yes| keep[Keep drafts on top]
  drafts -->|no| forge{Announcement has a forge source}
  forge -->|yes| gh[Fetch that forge tip]
  gh -->|got a tree| showSrc[Show the forge tree]
  gh -->|empty or failed| race[Race remaining clone URLs]
  forge -->|no forge| race
  race --> first[First non-empty listing among those remotes]
  keep --> readme[README and open-file follow that tree]
  showSrc --> readme
  first --> readme
```

**Other ways to get files** (not this race):

| Who | What happens |
| --- | --- |
| **`git clone` / SSH** | Talks only to the clone host (on this deployment: **`git.gittr.space`**). Bare repo on disk. |
| **gittr-mcp `getFile`** | Bridge, then a short GRASP list. Not the full Code-tab race. Prefer `bridgeListFiles` after a mirror, or resolve **30617 `clone[]`** and call the same HTTP APIs the UI uses. |

## Hosts on this deployment

| Host | What it is |
| --- | --- |
| **`git.gittr.space`** | Git over HTTPS and SSH. Clone URLs, bare repos, Push. |
| **`relay.gittr.space`** | Nostr relay (`wss://`). Kind **30617** announcements, stars, issues. Not a git clone host. |

Clone tags use the **git** host. The relay is how the announcement is found.

## Security (outbound remotes)

Clone / import / file-fetch APIs reject private, loopback, link-local, and metadata hosts (and DNS that resolves to them). Public HTTPS remotes work: GitHub, GitLab, Codeberg, GRASP (`relay.ngit.dev`, `git.gittr.space`, …), and self-hosted forges the **gittr server** can reach. Laptop-only NAS URLs (`*.local`, `192.168.*`) are not fetched from the server.

## Loading the file tree

1. **Browser `localStorage`** — owned or previously loaded trees show immediately. Opening someone else’s Code tab no longer wipes **that** repo’s `gittr_files__` cache (auto-clear keeps the open repo). Network refresh still runs when there is a GitHub mirror (or an npub/hex route that needs a live announcement).
2. **Embedded files** in a Nostr repo event (legacy / small repos).
3. **Kind 30617** on relays — published **`clone[]` and `source` tags are the map**. Query includes the viewer’s relays, NIP-34 discovery (`relay.gittr.space`, `relay.ngit.dev`, shakespeare, nostrhub, gitnostr, `nos.lol`), plus the announcement’s own `relays` tags and `wss://` on clone hosts.
4. **Timers:** after ~3s, multifetch and bridge fallback start **only if the tree is still empty** (a GRASP/GitHub listing that already painted must not start the same 3-way race again). After **20s**, the metadata sub closes. Well-known GRASP URLs are filled in when a matching 30617 has **empty** `clone[]`, when the only clones are Nostr-relay homepages (not git), or as last resort if **no** 30617 arrived by EOSE. If the 30617 already had `clone[]` tags, do **not** infer GRASP just because a later fetch run’s local URL array is empty — that replaced a full Clone URL list with four guessed hosts. GitHub-first success must keep `announcementClone` (do not rebuild a files-only object). Do not restart the whole file-fetch pipeline once those tags are present.
5. **Which tree:**
   - Forge **`source`** and no local drafts: fetch that forge first (`/api/git/repo-files`). That listing is the Code tab (smaller than the bridge is OK — upstream deletes).
   - Otherwise **parallel race** over `clone[]` (**45s** for the first success). **Winner among those remotes = first non-empty listing.** A 502 from one mirror does not block another. Clone tags whose host is `relay.*` and not a known GRASP git host are skipped for this race (they are Nostr relays, not git).
   - If the announcement JSON includes a README, that can paint **without** a git file listing. The tree still needs a clone URL gittr can actually `git clone`. A `https://relay.…` homepage that is not a known GRASP host is not git — we still try well-known GRASP paths and the announcement’s own relays.
   - Forge and self-hosted HTTPS are asked before GRASP; bare `http://IP:port` last.
   - GitHub in the URL list is preflighted up to 20s; success returns immediately.
   - With Amber / NIP-46 paired, HTTP concurrency is **2**.
6. **Per URL** (`parseGitSource`):
   - **GRASP** (`nostr-git`): if the clone host is **not** `git.gittr.space`, go straight to `GET /api/git/repo-files?sourceUrl=` (a bridge 404 used to sit in front of every foreign open). If the clone host **is** this deployment’s bridge: `GET /api/nostr/repo/files` → if empty, `repo-files` → optional `POST /api/nostr/repo/clone`.
   - **Self-hosted** (including a non-GRASP host with `/npub1…/repo`): **`repo-files` only**.
   - **Forge** (GitHub / GitLab / Codeberg): `repo-files` (server shallow clone); GitHub REST is fallback.
   - **`htree://`**: skipped here — see [Iris Hashtree](#iris-hashtree-htree) below.
7. Once a tree is on screen (`gittr_files` / live ref), that fetch is done. Extra clone successes update the sidebar; they do not restart the race or the README.

**Huge trees** (thousands of files): the bridge may return `listing: "shallow"` (one directory level). Opening a folder GETs that path’s children.

**File list dates:** `GET /api/nostr/repo/tree-last-commits` on the gittr mirror (text marker `>>>COMMIT<<<`, not `%x00`). A Nostr-only repo that was never pushed here has no per-file history; each row then shows the same latest repository update already used in the file-list header (`lastNostrEventCreatedAt`, else local `updatedAt`). The commit-message column stays blank. Folder rows have no blob size. When every `clone[]` host is a foreign GRASP (ngit, Shakespeare, …), the Code tab does **not** call `tree-last-commits` or `refs` — those 404s were a render storm after the tree had already arrived.

**Opening from a profile card:** the click stores that card’s `clone[]` in `sessionStorage` (`gittr:profile-open-v1`). The Code tab starts the file race from those URLs immediately. It does not wait for another `/api/nostr/profile-repos` relay scan (that scan can take many seconds) or for browser EOSE. Direct URL opens with no handoff still use profile-repos, then relays.

## Loading one file or folder README

Same winner as the tree. Branch comes from `?branch=`, then `filesBranch` / `resolvedBranch` from multifetch. Code, Commits, Blame, and the other repo tabs share that address-bar branch. Picking a branch on Code writes `?branch=` and the Commits tab follows it. A named branch is not replaced with `master` when that tip has its own history, and a later refresh of the branch list must not put the default back in the address bar. `main` and `master` still count as the same default tip.

1. Local overrides / IndexedDB (`resolveLocalOverrideBody`) — unpushed Upload drafts win until Push.
2. Multifetch **`successfulSources`** via `/api/git/file-content`.
3. If there is **no** forge upstream and **no** winner yet: bridge `GET /api/nostr/repo/file-content` (skip after a full 404).
4. Indexed / embedded listing body.
5. Forge `/api/git/file-content` when `shouldPreferUpstreamContent` (GitHub / GitLab.com / Codeberg only).
6. Remaining `clone[]` only if multifetch has no winners yet.
7. Binary → base64 / data URL in the browser.

Relative README images (`![…](file-fetch.gif)`) resolve against **that markdown file’s folder**. Status badges (`img.shields.io` / badgen) stay **inline in a row** like GitHub; only non-badge images get the scrollable block wrapper. GitHub gemoji shortcodes (`:no_entry:`) in README / file preview become Unicode emoji (`ui/src/lib/security/markdown-remark-plugins.ts`).

Repo **avatars** (Explore cards vs the repo header): stored / NIP-34 `image` → GitHub/GitLab/Codeberg raw logo file → bridge `/api/og/repo-image?avatar=1` (raw bytes) → owner kind-0 picture (`https` or inline `data:image/…` SVG). GRASP-only clones and `ai:user@host/…` strings are not GitHub. Never use JSON `file-content` as `<img src>` — that used to wipe the header to `/logo.svg`. The header stacks the same layers as Explore so a missing repo logo still shows the owner picture.

**Profile page avatars** use the same kind-0 `picture` (not the repo logo). `useBlossomMediaSrc` / `blossomMediaFallbackUrls` must pass through `data:image/…` — treating only `http(s)` as valid used to show `/logo.svg` on `/{npub}` while Explore still showed the inline SVG. Helper: `isDisplayableProfilePicture`. Social `og:image` in `[entity]/layout.tsx` points at the composed profile card (`/og/profile/{entity}`), which draws the https kind-0 picture inside the PNG. Inline data URIs stay off the meta tag.

Normal READMEs (up to ~200 KB) format automatically; only enormous bodies need **Show formatted README**.

### Content states

| State | Meaning | README / openFile |
| --- | --- | --- |
| **Local only** | Drafts / `hasUnpushedEdits` / overrides / IDB | Overrides / IDB first, else indexed body |
| **Nostr / GRASP only** | 30617 `clone[]` to `git.gittr.space` or other GRASP; no forge `source` | Bridge `file-content`, then GRASP HTTPS / indexed |
| **External git source** | Forge `sourceUrl` | Forge `/api/git/file-content`; bridge is fallback |
| **On gittr bridge** | Bare under `reposDir/{pubkey}/{repo}.git` | Bridge when there is no forge; if also forge-imported, use the **forge** tip |

**Overrides:** small text lives in `gittr_overrides__*`. Large / binary drafts (GIFs, folder packs) live in IndexedDB (`gittr-overrides-v1`); storage only keeps a `__gittr_idb__:mime` pointer. Anything that **reads file contents** (Push, Pages, README, openFile, blame, merge) uses `loadRepoOverridesResolved` / `resolveLocalOverrideBody`.

## Classification (`parseGitSource`)

| Pattern | Type | Fetch path |
| --- | --- | --- |
| Known GRASP host + `/npub1…/repo`, or `/grasp/npub1…/repo` | `nostr-git` | Bridge → `repo-files` → optional bare mirror |
| Other host + `/npub1…/repo` (home NAS, …) | `self-hosted-git` | **`repo-files` only** |
| github.com / gitlab.com / codeberg.org | forge | `repo-files` / forge APIs |
| Other `https://host/owner/repo` | `self-hosted-git` | `repo-files` |

`git@host:path` is normalized to HTTPS for HTTP APIs. Generic `user@host:path` (no `://`) is self-hosted git for `/api/git/*`.

## Iris Hashtree (`htree://`)

Some NIP-34 announces (e.g. [Iris Git](https://git.iris.to/)) use `clone` → `htree://npub1…/repo` (needs `git-remote-htree` on the machine) and `web` → `https://git.iris.to/#/…`. gittr labels these and, when every clone is Hashtree-only, shows an Iris CTA plus copyable `git clone htree://…`. The bridge cannot clone `htree://`.

Do **not** rewrite `htree://` to `https://htree://…`. That string is not HTTPS git: it is typed `unknown`, the Iris empty-state vanishes, and multi-source fetch can sit until the 45s first-success timeout. Treat `htree://`, `https://htree://…`, and hostname `htree` as Hashtree-only — skip bridge / `/api/import` / generic HTTPS listing.

## GRASP remotes

Many GRASP hosts have no file-browse REST API — only `git clone` over HTTPS. For each clone URL, in parallel:

1. On-disk bridge — `GET /api/nostr/repo/files`
2. Remote shallow clone — `GET /api/git/repo-files?sourceUrl=` (returns files to the UI when the remote has commits)
3. Bare mirror — `POST /api/nostr/repo/clone`, then bridge reads (~12s)

Wrong default branch is common (`main` vs `develop`). Files, file-content, and tree-last-commits fall back `main`↔`master`, then the bare HEAD, then other heads. Success includes the resolved `branch`.

The gittr bridge **404s** `GET /api/nostr/repo/files` when this host is not in `clone[]`. That is expected: the UI then reads the owner’s announced clone host. Foreign GRASP is not permanently copied onto `git.gittr.space`. The **Commits** tab uses the same rule: `GET /api/nostr/repo/commits?cloneUrl=` temp-fetches git log; do not `POST /clone` ngit/Shakespeare onto the bridge (that 400s and used to paint “No commits found”).

A commit’s **file diff** is `GET /api/nostr/repo/commit-diff?sha=&branch=`. The SHA must be reachable from `refs/heads/<branch>` on the mirror. A missing branch does not fall back to master. GitHub is only used when this host has no copy of that commit. Opening `ban-descendants` used to ask GitHub by SHA and then say “no file changes” for commits that exist only on the mirror.

## What “newest” means

| Question | Behaviour |
|----------|-----------|
| Newest **live announcement** (30617)? | Yes — highest `created_at`. Soft-deleted latest 30617 → no files, repo is deleted. |
| Newest **git commit across every clone host**? | No. Kind **30618** is not compared across `git.gittr.space` / ngit / GitHub to pick a tip. |
| Forge **`source`** vs stale bridge listing? | The forge listing is the Code tab (no local drafts). Push then syncs the bridge to that tip. |
| Several GRASP clones, no forge? | First non-empty listing among those URLs. |

Star, Watch, Public/Private, Refetch, Commits, and new Issue/PR use the **same** 30617 as file fetch (`resolveLiveRepoAnnouncement`).

## GitHub / forge mirror

When a GitHub (or GitLab / Codeberg) `source` / `clone` URL exists, that forge is authoritative for the **tree** unless the user has unpushed edits. **About / description** stays owner-set; GitHub only fills empty or placeholder About text.

**Refetch** after import: small trees may hydrate a few text files via `/api/git/file-content`. Large trees (≥ 50 files) skip that flood; Push announces the forge tip with one `POST /api/nostr/repo/sync-from-source`. Refetch is tip sync, not a local rewrite (`hasUnpushedEdits` stays false).

The browser does not `fetch(raw.githubusercontent.com)` for file bodies (no CORS). README images may **hotlink** GitHub raw; on failure they fall back to same-origin file APIs.

A richer local tree is kept for **Nostr-only** repos (so a thin GRASP listing cannot wipe folders). A declared forge `source` / `forkedFrom` **may shrink** the tree to match upstream (deletes included), and **Refetch** always may.

**Suspended or blocked forge (HTTP 403, including GitHub “account was suspended”):** the refusal is the forge. It does not delete a bare repo that already has branches. The Code tab still asks that forge because `source` is set, and it also races `clone[]` (including `git.gittr.space`). A winning gittr listing is the file tree. The copy-clone button can still prefer the forge URL. Opening one file tries the forge, then the bridge. Old GitHub issues and pull requests will not load; **New issue** / **New pull request** are Nostr and do not need the forge. To do and Discussions stay the forge’s read-only tabs until `source` is gone. The next website Push with no local edits tries `sync-from-source` once; on failure it keeps existing bridge refs and does **not** clear `source`, so the repo does not become Nostr-only. Clearing `source` and Pushing from a browser that only has file names is refused (`blockPushWhenFileBytesMissing`) so an empty branch is not published. Do not point a new forge URL at `sync-from-source` / MCP `mirrorRepo` unless `git ls-remote` on that URL already shows the commits to keep — a successful copy force-updates every branch on the gittr bare repo to match that URL. The repo sidebar (**If this git host is gone**, owner only) has two guarded actions and no third: **Keep the Nostr git copy** republishes kind 30617 with `source-cleared`, leaves the dead host out of `clone[]`, and does not fetch. It first requires `git ls-remote` on `https://git.gittr.space/<npub>/<repo>.git` (or another listed Nostr git host) to show the same branch tips. **Check this server** / **Use** sends `onlyIfSameTips`. The server checks `git ls-remote`, fetches into a side namespace, checks again, and refuses before it deletes the bare repo or moves a branch that is already there. A normal Push does not send that flag, so a forge that is genuinely ahead can still update. If the tips differ, nothing is fetched. People: Help → “When your git host goes dark”. Agents: gittr-mcp `docs/AGENT-WORKFLOW.md`.

**Hollow extras:** path-only rows (no file bytes) — often leftover `dist/*` from import — do **not** count as a richer tree and do **not** block persist. Real local uploads with bodies are kept. A stuck `hasUnpushedEdits` flag plus empty `dist/` stubs was making Push look like it skipped the already-published repo and never refreshed README.

**Pages:** owners go live with **Push Manifest** (Blossom + kind 35128, same signer as Push — including Amber). Manifest bytes come from GitHub/the git bridge first; leftover `gittr_files` / `gittr_overrides` in this browser are only a fallback so Refetch + Push Manifest cannot re-publish an old `index.html` while Code-tab preview already shows GitHub. The **gittr** monorepo Page is the docs hub (`index.html`, `docs-site/`, `docs/` media) — `ui/` and other forge trees are skipped so Push Manifest is not ~800 Next.js files. Helper-tools stays a small site next to `index.html`. One Push Manifest signs every file into a single upload note. Our server rejects that note once it is longer than 8 KB. Push Manifest stops before signing and tells the owner how many files to remove. We do not split the signature into batches and we do not raise the nginx header buffer. A bigger site keeps its files on the owner's own Blossom server. A README pagelink and custom site name are optional. **Open a tracking issue** is for non-owners only; it is not a pull request and does not publish the site. A custom Pages name is stored in the browser (not on kind 30617); hydrate must not wipe it. NIP-5A names are 1–13 characters because the host is one DNS label (`50-char pubkey` + name ≤ 63). `conference-loop` → `conference-lo`. Names like `gittr` / `gittr-…` are reserved for everyone except the platform npub `npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc`. Code-tab HTML preview loads relative CSS via `/api/gittr-pages/preview-asset` (a GitHub `<base>` tag is blocked by CSP). Profile Pages cards match named `{pubkeyB36}{dTag}` hosts, not only `npub1…` root sites. The profile reads `GET /api/gittr-pages/status-sites?author=…` from the live gateway dump — do not use Next’s Data Cache for `manifests.json` (it cannot store >2MB, so the directory froze on an old snapshot).

The **nsite-gateway** (`pages.gittr.space`) is not a third-party cache in front of “the network.” It only lists sites that are in **its** in-memory event store. That store used to hydrate from public relays (Damus, nos.lol, …) every **10 minutes**, and a bulk `since=newest-of-any-site+1` skipped a republish that was older than some other author’s latest row. Links and the profile **do not invent** a Pages URL — they wait for `/status/manifests.json`. So a Push Manifest that landed on `wss://relay.gittr.space` could serve HTML if you already knew the host (per-request fetch via outboxes) while About → Links and the profile stayed empty, and an existing host like `gittr-docu` kept the **old** blob because the store already had that replaceable. Production `NOSTR_RELAYS` must include `wss://relay.gittr.space`, live subscribe (`RELAY_SYNC_INTERVAL=live`), and Push Manifest calls `GET /api/gittr-pages/ingest` so the gateway loads that pubkey+d immediately. While Amber is paired, the page’s normal relay pool **strips** `relay.gittr.space` (it is the bunker socket). A Push Manifest that only uses that pool never reaches the directory, even when the popup says it was sent to 16 relays. After the signature, gittr saves the kind **35128** on its own short socket via `POST /api/gittr-pages/directory-relay` (`relay.gittr.space`, then `nsite.run`) and closes it before the next Amber prompt. Site HTML uses `Cache-Control: max-age=0, must-revalidate` (ETag = blob sha256) so clicking the link is not a one-hour browser cache of the previous `index.html`. After ingest, the success popup uses the same ✅ / ⚠️ / ❌ language as repo Push; if the directory has not listed the host yet it says so (seconds, not 10 minutes). Hub maps point sibling boxes at `*.pages.gittr.space` and stay in the same tab; gittr.space / GitHub / Blossom / Help open in a new tab. `/pages` search filters as you type (including kind-0 author names and the Pages `d` tag), not only after a submit.

## Sidebar: Source and Nostr Backups

- **Source** is the forge URL from the announcement when one exists. For Nostr-only repos it is a GRASP clone from the same event (on this deployment, `git.gittr.space` when that host is listed).
- **Nostr Backups** shows every `clone[]` host from the kind **30617** (union across snapshots for this `d` tag) plus forge `source`. **has files** is a badge on each listed HTTPS clone when `git ls-remote --heads` sees refs (`GET /api/git/clone-heads`) — including `git.gittr.space` after a gittr Push. That check is **not** the Code-tab file-fetch winner. GitHub winning the tree must not leave gittr unbadged. Inferred fetch hosts (uid.ovh) stay off the list unless the event named them.
- After Clear local / flush, the live 30617 still fills description, clone tags, and event id.

## Push tip

SSH and HTTPS `git push` write real objects into the bridge bare repo. **UI Push** with a forge `source` and no local edits syncs that bare tip from the forge (`sync-from-source`) and announces those SHAs in kind **30618**. MCP `createRepo` / `mirrorRepo` advertise the full GRASP push clone set; forge URLs stay in `source`.

## Ops

- Set `GIT_NOSTR_BRIDGE_REPOS_DIR` if Next and the bridge run as different users.
- `GET /api/git/repo-files` runs **on the gittr server**. Home NAS URLs in `clone[]` must be reachable from that host, not only from the visitor’s laptop.
- Push troubleshooting: [BRIDGE_PUSH_DEBUGGING.md](BRIDGE_PUSH_DEBUGGING.md).

## Tests

| Suite | Command |
| --- | --- |
| UI tip / clone / timestamps | `cd ui && npm run test:regressions` |
| MCP clone set + forge match | `cd ../gittr-mcp && npm run test:regressions` |

## Integrators

- Snippets: [gittr-helper-tools `snippets/file-fetching`](https://github.com/arbadacarbaYK/gittr-helper-tools) — keep `parseGitSource` in sync with this file.
- Sidebar policy: `snippets/filter-display-clone-urls`.
- MCP: gittr-mcp `docs/MCP-GITTR-PARITY.md`.
