# Documentation index

**Browser hub:** [`../index.html`](../index.html) — live [gittr-docu](https://3un05jr4dnwh6njreq6uhzgv67st83jxi5lnpsbf8y3dkdq1qkgittr-docu.pages.gittr.space/). Cookbook: [gittr-snips](https://3un05jr4dnwh6njreq6uhzgv67st83jxi5lnpsbf8y3dkdq1qkgittr-snips.pages.gittr.space/) · [repo](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr-helper-tools).

Start here:

| Doc | When |
|-----|------|
| [../README.md](../README.md) | What gittr is |
| [gittr-platform.gif](gittr-platform.gif) / [gittr-platform.netdraw.json](gittr-platform.netdraw.json) | Platform map — who talks to whom |
| [file-fetch.gif](file-fetch.gif) / [FILE_FETCHING_INSIGHTS.md](FILE_FETCHING_INSIGHTS.md) | Where Code-tab files come from (map + fetch timeline) |
| [SETUP_INSTRUCTIONS.md](SETUP_INSTRUCTIONS.md) | Production install (includes gittr Android / Zapstore APK tags) |
| [../android-app/README.md](../android-app/README.md) | Thin `space.gittr.app` WebView APK for GitHub Releases / Zapstore |
| [LOCAL_SETUP.md](LOCAL_SETUP.md) | Dev on localhost |
| [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) | Checklist, env table, backups |

## Stack

| Doc | When |
|-----|------|
| [GIT_NOSTR_BRIDGE_SETUP.md](GIT_NOSTR_BRIDGE_SETUP.md) | Bridge only |
| [GO_MODULE_EXPLANATION.md](GO_MODULE_EXPLANATION.md) | Why the module path looks like GitHub; websocket / x/mod pins |
| [SSH_GIT_GUIDE.md](SSH_GIT_GUIDE.md) | Terminal git |
| [GRASP_RELAY_SETUP.md](GRASP_RELAY_SETUP.md) | Relay kinds / GRASP / dashboard Amber login |
| [FILE_FETCHING_INSIGHTS.md](FILE_FETCHING_INSIGHTS.md) | How files load in the UI |

## Protocol & integrations

| Doc | When |
|-----|------|
| [NIPS_AND_EVENT_KINDS.md](NIPS_AND_EVENT_KINDS.md) | Event kinds, interop |
| [NIP46_REMOTE_SIGNER_INTEGRATION.md](NIP46_REMOTE_SIGNER_INTEGRATION.md) | Remote signer |
| [NIP25_STARS_NIP51_FOLLOWING.md](NIP25_STARS_NIP51_FOLLOWING.md) | Stars / follow lists |
| [GITHUB_IMPORT_IDENTITY_MATCHING.md](GITHUB_IMPORT_IDENTITY_MATCHING.md) | GitHub contributors ↔ Nostr (incl. noreply lookalikes) |
| [WOT.md](WOT.md) | Web of Trust badges on profiles, repos, apps, Pages. Snippet: [wot-trust-badges](https://github.com/arbadacarbaYK/gittr-helper-tools/tree/main/snippets/wot-trust-badges) |
| [SEO.md](SEO.md) | Sitemap, metadata |
| [NGINX_NIP05_RESOLUTION.md](NGINX_NIP05_RESOLUTION.md) | NIP-05 hosting |

## Ops / debugging

| Doc | When |
|-----|------|
| [INCIDENT-2026-12-30.md](INCIDENT-2026-12-30.md) | 30–31 Dec 2026 incident: timeline, IOCs, hashes, and response steps other operators can reuse |
| [GITTR_PAGES_CURATION.md](GITTR_PAGES_CURATION.md) | Pages publisher blocklist and public kind `10000` mute list |
| [BRIDGE_PUSH_DEBUGGING.md](BRIDGE_PUSH_DEBUGGING.md) | Push failures |
| [CLI_PUSH_EXAMPLE.md](CLI_PUSH_EXAMPLE.md) | HTTP push API |
| [GITHUB_PRIVATE_REPO_ACCESS.md](GITHUB_PRIVATE_REPO_ACCESS.md) | Private GitHub import |
| [../ui/GITHUB_OAUTH_SETUP.md](../ui/GITHUB_OAUTH_SETUP.md) | GitHub OAuth |

## Infra

| Path | When |
|------|------|
| [../nginx.gittr.conf.example](../nginx.gittr.conf.example) | nginx |
| [../infra/nsite-gateway/README.md](../infra/nsite-gateway/README.md) | gittr Pages gateway |

Older one-off fix notes (`413_*`, `FIXES_SUMMARY`, etc.) are historical; prefer the docs above.
