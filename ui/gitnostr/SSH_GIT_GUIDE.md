# SSH & Git Access Guide for git-nostr-bridge

**`git-nostr-ssh`** handles `git clone`, `push`, and `pull` over SSH. The bridge mirrors bare repos and loads **`authorized_keys`** from Nostr **kind 52** events.

**Same bare repo, other transports:** **HTTPS** (nginx in front of the bridge) and **`nostr://`** with [git-remote-nostr](https://github.com/DanConwayDev/ngit-cli) when the repo is on the bridge.

**SSH vs gittr Code tab:** SSH/HTTPS serve this bridge’s `repositoryDir`. The website uses the latest live **30617**; a forge **`source`** is the Code-tab tree when present (this disk can be behind until Push `sync-from-source`); otherwise first non-empty `clone[]` listing. See gittr [`FILE_FETCHING_INSIGHTS.md`](https://github.com/arbadacarbaYK/gittr/blob/main/docs/FILE_FETCHING_INSIGHTS.md). Local twin: [`docs/file-fetch-flow.md`](docs/file-fetch-flow.md).

Hosts: **gittr.space** uses `git.gittr.space`, or run your own bridge — [README.md](README.md) · [docs/STANDALONE_BRIDGE_SETUP.md](docs/STANDALONE_BRIDGE_SETUP.md).

The bridge kind-52 Authors filter includes **repo owners** (`Repository.OwnerPubKey`) and permission targets. Paste real OpenSSH pubkeys (`ssh-ed25519` or a hardware `sk-ssh-ed25519` key). RSA and ECDSA still work. DSA (`ssh-dss`) is rejected. Comments with spaces are accepted.

Leave key exchange to OpenSSH. 9.0+ already prefers the hybrid `sntrup761x25519`. OpenSSH 10 prefers `mlkem768x25519-sha256`. Do not pin an old Diffie-Hellman list. Turn password login off for `git` and `git-nostr` (`PasswordAuthentication no`); those accounts have a shell, and the git-only limit is on the public-key line.

## Quick Start: Set Up SSH Keys

Keys are **Nostr events (kind 52)**. The bridge watches relays and rewrites `~git-nostr/.ssh/authorized_keys`. Publish a key by **any** of these—pick one:

#### Option 1: git-nostr-cli (`gn`) — no UI

```bash
# Build git-nostr-cli if you haven't already
cd gittr-git-bridge
make git-nostr-cli

# Publish the Ed25519 public key. Make it with: ssh-keygen -t ed25519 -C "gittr"
./bin/gn ssh-key add ~/.ssh/id_ed25519.pub
```

#### Option 2: Any Nostr signer

Publish a kind **52** event (SSH public key tag) to the same relays the bridge uses, with your usual client (nak, custom app, etc.). The bridge treats it the same as `gn` or the gittr UI.

#### Option 3: gittr.space

**Settings → SSH Keys** — **Add Key** opens the paste form under the button. Paste `~/.ssh/id_ed25519.pub` (from `ssh-keygen -t ed25519 -C "gittr"` on your machine; in-browser generate is disabled). An old RSA or ECDSA key still works. DSA is refused. git.gittr.space has no password. The page **signs kind 52** with **NIP-07**, **NIP-46 remote signer (Amber / bunker)**, or nsec — approve the signer prompt — then publishes to relays and POSTs to the bridge. Git-oriented relays may reject bare kind-52 events; the bridge POST still enables SSH. The Settings UI also queries general relays (`relay.damus.io`, `nos.lol`) so the key list does not look empty.

**Important**: KIND_52 is used by this bridge for SSH keys, but NIP-52 defines KIND_52 for Calendar Events. This is a known conflict. Some relays may reject KIND_52 events. If publishing fails, try a different relay (relay.damus.io, nos.lol typically work).

## Repository URL Formats

The bridge supports multiple formats for the owner identifier in clone URLs:

```bash
# Production gittr host (SSH subdomain) — use the clone URL your forge shows if different
git clone git@git.gittr.space:<YOUR_NPUB>/repo-name.git

# Using NIP-05 (human-readable)
git clone git@git.gittr.space:alice@example.com/repo-name.git

# Self-hosted bridge: replace host with your GIT_SSH_BASE / server name
git clone git@your-bridge.example:<YOUR_NPUB>/repo-name.git
```

All three formats resolve to the same repository.

## SSH Username Compatibility

Both SSH usernames are supported for Git operations:

```bash
git clone git-nostr@git.gittr.space:<owner-identifier>/<repo-name>.git
git clone git@git.gittr.space:<owner-identifier>/<repo-name>.git   # same keys, GitHub-style user
```

Both usernames hit the same `git-nostr-ssh` handler. **Use the SSH hostname your operator configured** (`NEXT_PUBLIC_GIT_SSH_BASE` on gittr, often `git.gittr.space`).

### `nostr://` remotes

With **git-remote-nostr** installed and the repo on the bridge:

```bash
git clone nostr://<npub>/<repo-name>
git remote add origin nostr://<npub>/<repo-name>
```

SSH and `nostr://` both target the same NIP-34 repo on the bridge.

### Register a repo on Nostr first

The bridge needs a repo announcement (**kind 30617**, or legacy **51**) before SSH works:

- **CLI:** `gn repo create <name>` (see [README — gn](README.md#git-nostr-cli-gn))
- **MCP:** gittr-mcp `createRepo` (HTTPS + local nsec — no SSH, no website)
- **gittr website (optional):** **Create repository** → empty repo → after `git push`, **Push to Nostr**

SSH itself never goes through the website. After a kind-52 key is registered (`gn ssh-key add`, any signer, or Settings → SSH Keys), `git clone`/`git push` are laptop → `git-nostr-ssh` → bare repo.

## Workflow 1: Create and Add Files via SSH

### 1.1 From a Local Source

Create a new repository and push your local files:

```bash
# 1. Create the repo (website, `gn repo create`, or MCP createRepo)

# 2. Clone the empty repository
git clone git@git.gittr.space:<your-identifier>/<repo-name>.git
cd <repo-name>

# 3. Copy your local files into the cloned repository
cp -r /path/to/your/local/files/* .

# 4. Commit and push
git add .
git commit -m "Initial commit: Add files from local source"
git push origin main

# 5. Publish to Nostr (website Push to Nostr, MCP, or gn)
```

### 1.2 From GitHub to Nostr Using Gittr

Import a GitHub repository to Nostr:

```bash
# 1. Clone from GitHub
git clone https://github.com/<username>/<repo-name>.git
cd <repo-name>

# 2. Register repo on Nostr (gn repo create <name> OR gittr "Create repository")

# 3. Add gittr as a remote
git remote add gittr git@git.gittr.space:<your-identifier>/<repo-name>.git

# 4. Push to gittr
git push gittr main

# 5. Publish to Nostr (website Push to Nostr, MCP, or gn)
```

### 1.3 From a Git Server

Import from any Git server (GitLab, self-hosted, etc.):

```bash
# 1. Clone from the Git server
git clone https://git.example.com/<username>/<repo-name>.git
cd <repo-name>

# 2. Register repo on Nostr (gn repo create <name> OR gittr "Create repository")

# 3. Add gittr as a remote
git remote add gittr git@git.gittr.space:<your-identifier>/<repo-name>.git

# 4. Push to gittr
git push gittr main

# 5. Publish to Nostr (website Push to Nostr, MCP, or gn)
```

### 1.4 From Codeberg

Import from Codeberg:

```bash
# 1. Clone from Codeberg
git clone https://codeberg.org/<username>/<repo-name>.git
cd <repo-name>

# 2. Register repo on Nostr (gn repo create <name> OR gittr "Create repository")

# 3. Add gittr as a remote
git remote add gittr git@git.gittr.space:<your-identifier>/<repo-name>.git

# 4. Push to gittr
git push gittr main

# 5. Publish to Nostr (website Push to Nostr, MCP, or gn)
```

## Workflow 2: Delete or Add Files in Existing Repos via SSH

### 2.1 From a Local Source

Update an existing repository with local changes:

```bash
# 1. Clone the existing repository
git clone git@git.gittr.space:<owner-identifier>/<repo-name>.git
cd <repo-name>

# 2. Make your changes
# Add new files
cp /path/to/local/file.txt .

# Delete files
rm unwanted-file.txt

# Modify existing files
echo "# Updated content" >> README.md

# 3. Commit and push
git add .
git commit -m "Update: add new files, remove old files, modify existing"
git push origin main

# 4. Changes appear in web UI after pushing
```

### 2.2 From GitHub to Nostr Using Gittr

Sync updates from GitHub to an existing Nostr repository:

```bash
# 1. Clone the existing Nostr repository
git clone git@git.gittr.space:<your-identifier>/<repo-name>.git
cd <repo-name>

# 2. Add GitHub as a remote
git remote add github https://github.com/<username>/<repo-name>.git

# 3. Fetch and merge from GitHub
git fetch github
git merge github/main --allow-unrelated-histories

# 4. Push to gittr
git push origin main

# 5. Publish updated state to Nostr (website Push to Nostr, MCP, or gn)
```

### 2.3 From a Git Server

Sync updates from any Git server to an existing Nostr repository:

```bash
# 1. Clone the existing Nostr repository
git clone git@git.gittr.space:<your-identifier>/<repo-name>.git
cd <repo-name>

# 2. Add the Git server as a remote
git remote add source https://git.example.com/<username>/<repo-name>.git

# 3. Fetch and merge
git fetch source
git merge source/main --allow-unrelated-histories

# 4. Push to gittr
git push origin main

# 5. Publish updated state to Nostr (website Push to Nostr, MCP, or gn)
```

### 2.4 From Codeberg

Sync updates from Codeberg to an existing Nostr repository:

```bash
# 1. Clone the existing Nostr repository
git clone git@git.gittr.space:<your-identifier>/<repo-name>.git
cd <repo-name>

# 2. Add Codeberg as a remote
git remote add codeberg https://codeberg.org/<username>/<repo-name>.git

# 3. Fetch and merge
git fetch codeberg
git merge codeberg/main --allow-unrelated-histories

# 4. Push to gittr
git push origin main

# 5. Publish updated state to Nostr (website Push to Nostr, MCP, or gn)
```

## Publishing to Nostr (NIP-34 Events)

When you `git push` over SSH (or MCP `pushToBridge` over HTTPS), the **git objects** land on the bridge. Making the repo visible to other Nostr clients is a **separate** announce:

Pick **one**:

1. **Website:** repo page → **Push to Nostr**. Approve the signature however you logged in:
   - **NIP-07** browser extension, or
   - **NIP-46 remote signer** (Amber on your phone, bunker, …), or
   - nsec in the browser (not recommended)
2. **MCP:** `createRepo` / `publishRepoAnnouncement` + `publishRepoState` (local `nsec`, no SSH, no Amber / NIP-46)
3. **CLI:** `gn repo create` / equivalent `gn` publish (local `nsec`)

This publishes:
- **Announcement event** (kind 30617) - Announces your repository
- **State event** (kind 30618) - Contains current repository state (branches, commits, etc.)

**Important**: 
- `git push` / MCP `pushToBridge` update the repository on the bridge server
- Announcing publishes NIP-34 events to Nostr relays
- Both are needed for full functionality: bridge for git operations, Nostr events for discovery
- Publishing to Nostr always requires **a signer**. On gittr.space that is **NIP-07**, **NIP-46 remote (Amber / bunker)**, or nsec. MCP/`gn` use a local `nsec`.

## Push Paywall Flow (Optional Per Repository)

Some repositories require sats payment before push is accepted.

Flow:
1. Repo owner sets **Push Cost (sats)**.
2. User opens repo in web UI and clicks **Push to Nostr** to create invoice.
3. User pays the invoice (QR/BOLT11).
4. Server grants short-lived, **single-use** push authorization.
5. User retries `git push` to continue the Git operation. **Each successful push consumes one authorization.**

Notes:
- Repo owners can enable non-zero Push Cost after configuring either LNbits Invoice Key or Blink API Key in Settings -> Account.
- For SSH, authorization is bound to payer pubkey + owner/repo, so concurrent users are authorized independently.

## Troubleshooting

### SSH asks for a password (after you added your key)

git.gittr.space has no password. Cancel the prompt. The public key was not the one the server accepted (your client may still ask before it gives up).

1. **Confirm you use the right private key** (same machine where you generated or pasted the **public** key into Settings → SSH Keys):
   ```bash
   GIT_SSH_COMMAND='ssh -v -o IdentitiesOnly=yes -i ~/.ssh/id_ed25519' git ls-remote git@git.gittr.space:<your-npub>/<repo>.git
   ```
   In the `-v` output you should see **Offering public key** and then **Server accepts key** (or similar). If it skips your key, fix the `-i` path or add the key to `ssh-agent`.

2. **Try the `git-nostr@` username** if `git@` still misbehaves on your network or client; both are valid on gittr.

3. **Wait a few seconds** after saving the key in the web UI so relays and the bridge can refresh `authorized_keys`.

4. **Server operators:** if `sshd` was configured with `Match User git` and a **separate** `AuthorizedKeysFile /etc/ssh/git-authorized_keys`, that file is a **manual copy** of keys and goes **stale** whenever someone adds a key in the UI — `git@` logins then fail until sshd reads the **live** file the bridge updates (`/home/git-nostr/.ssh/authorized_keys`). See `docs/SETUP_INSTRUCTIONS.md` and `scripts/ensure-sshd-git-live-authorized-keys.sh` in the gittr repo.

### "Permission denied (publickey)"
- Ensure your SSH key is added in Settings → SSH Keys
- Check that your private key is in `~/.ssh/` with correct permissions (600)
- Verify the bridge service has processed your key (may take a few seconds)
- Force a single key to avoid auth spam:
  - `GIT_SSH_COMMAND='ssh -o IdentitiesOnly=yes -i ~/.ssh/id_ed25519' git ls-remote git-nostr@git.gittr.space:<owner>/<repo>.git`
- If you see `Too many authentication failures`, your SSH agent likely offered too many keys. Use `IdentitiesOnly=yes` as shown above.
- If your IP was previously blocked by fail2ban, retry after unban/ban expiry.

### "Permission denied" (for write operations)
- Only repository owners and users with WRITE or ADMIN permissions can push
- Check repository permissions in Settings → Repository → Permissions

### "push payment required for '<owner>/<repo>' (<n> sats)"
- If SSH prints `pending invoice (BOLT11): ...`, pay that exact invoice.
- If no invoice is printed, generate one in the repository web UI (Push to Nostr).
- Retry `git push`.
- If owner setup fails, verify Settings -> Account has either LNbits Invoice Key or Blink API Key configured.

### "push payment authorization expired"
- The paid authorization window expired.
- Pay the printed pending invoice (if shown) or create/pay a fresh invoice, then retry push.

### "Repository not found"
- Check that the repository exists on gittr
- Verify the clone URL format is correct
- If you just created the repository, wait a moment for the bridge to process it

### "Network is unreachable" (port 22)
- Verify SSH port 22 is accessible: `ssh -v git-nostr@git.gittr.space`
- Check if your network/firewall blocks port 22
- Try HTTPS clone instead: `git clone https://git.gittr.space/<owner-identifier>/<repo-name>.git` (or your operator’s HTTPS git host)

## Security Notes

### ✅ What's Safe

- **Only public keys are published**: SSH public keys are designed to be shared publicly (same as GitHub, GitLab, etc.)
- **Private keys NEVER leave your device**: SSH private keys are only stored locally in `~/.ssh/`

### ⚠️ Important: localStorage Security

**Critical**: Data stored in browser localStorage is **NOT encrypted**.

**What's stored in localStorage**:
- ✅ **SSH Public Keys**: Safe - public keys are meant to be public
- ✅ **Repositories, settings, UI preferences**: Low risk
- ⚠️ **Nostr Private Keys (nsec)**: **STORED AS PLAINTEXT** if you logged in with nsec in the browser. NIP-07 and NIP-46 remote signers do **not** put the nsec in localStorage.

**What's NOT stored in localStorage**:
- ❌ **SSH Private Keys**: **NEVER stored** - Only downloaded once and saved to `~/.ssh/` on your local machine

**Best Practices**:
- ✅ **NIP-07 extension or NIP-46 remote signer (Amber / bunker)** (recommended): Nostr private keys stay on the extension or the phone/bunker, never in localStorage
- ✅ **SSH Private Keys**: Never stored in browser - only in `~/.ssh/` on your local machine
- ⚠️ **nsec in the browser**: If you must, use a dedicated browser profile — MCP/`gn` can keep the nsec in a keys file instead

## See Also

- **[SSH & Git guide (gittr docs)](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr?file=docs/SSH_GIT_GUIDE.md&branch=main)** — laptop SSH, website (optional), and MCP HTTPS are three doors into the same host
- [git-nostr-bridge README](README.md) - Setup and configuration instructions
- [git-nostr-cli Usage](README.md#git-nostr-cli-gn) - Command-line tool documentation
