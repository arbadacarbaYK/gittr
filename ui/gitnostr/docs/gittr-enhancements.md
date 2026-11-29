# gittr.space Bridge Enhancements

**Browse on gittr:** [arbadacarbaYK/gittr-git-bridge](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr-git-bridge?branch=main) — also built from [gittr `ui/gitnostr/`](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr?file=ui/gitnostr/README.md&branch=main).  
This document describes production bridge features gittr relies on.

![Diagram of enhancements](./gittr-enhancements.png)

> **Badge legend:** 🆕 marks bridge features used on gittr production.

## Feature summary

| Area | What changed | Why it matters |
| ---- | ------------ | -------------- |
| 🆕 HTTP API endpoint (`/api/event`) | Optional listener that accepts POSTed NIP-34 events and injects them into the bridge without waiting for relay propagation. Configured via `BRIDGE_HTTP_PORT` (defaults to `8080`, can be unset to disable). | Lets the UI confirm a push immediately and avoids 1–5s propagation lag while still staying compatible with relays. |
| 🆕 Direct event channel | New `directEvents` queue for HTTP submissions, merged with relay events via `mergedEvents` channel. | Events published via HTTP and relays are coalesced before processing, so nothing is lost or processed twice. |
| 🆕 Deduplication + "seen" cache | Shared map guarded by mutex ensures that events submitted via HTTP do not retrigger after the relay broadcasts them. | Prevents duplicate repo creation or key updates when events arrive through multiple paths. |
| 🆕 Watch-all mode | If `gitRepoOwners` is empty in the config, the bridge monitors **all** authors’ NIP-34 events (ACL/metadata). **Bare disk** is created only when `clone[]` includes this GRASP host (`git.gittr.space`) — not a full mirror of every GitHub/ngit announce. | Public GRASP hosting without storing the whole Nostr-git network. |
| 🆕 Structured logging | Unified log prefixes (`[Bridge]`, `[Bridge API]`, emojis) make it obvious which subsystem emitted a line. | Helps operators debug mixed HTTP/relay flows quickly. |

### Configuration knobs

- **`BRIDGE_HTTP_PORT` env** – Leave it unset to disable the HTTP listener entirely (pure relay mode,
  identical to relay-only mode). Set it when you want to POST events directly (defaults to `8080`, but any
  port works and you can reverse-proxy it for auth/TLS).
- **`gitRepoOwners` array** – Non-empty = only listed pubkeys’ announces are processed. **Empty** = watch-all *events*. Bare repos still require a `git.gittr.space` (or this host’s) clone tag to materialize on disk.
- **Clone tags (hosting signal)** – Bare disk is created only when `clone[]` includes **this GRASP host** (e.g. `git.gittr.space`). Foreign GitHub/ngit/shakespeare announces update ACL/SQLite only — they are **not** `git clone`’d onto the server. Forge fill is explicit (UI sync-from-source / import / push). Soft-delete 30617 via relays or `POST /api/event` removes the bare tree.

See [`docs/STANDALONE_BRIDGE_SETUP.md`](docs/STANDALONE_BRIDGE_SETUP.md) for a full
configuration reference for standalone bridge hosts.

