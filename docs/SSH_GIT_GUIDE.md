# SSH & Git Access Guide

SSH for gittr.space uses **[gittr-git-bridge](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr-git-bridge?branch=main)** (`git-nostr-bridge` + `git-nostr-ssh` on **`git.gittr.space`**). You do **not** install the bridge locally to contribute—connect with normal `git` like GitHub. Self-hosters: [bridge SSH guide](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr-git-bridge?file=SSH_GIT_GUIDE.md&branch=main).

**SSH is bridge-native**, not “only via the website.” Keys are **Nostr kind 52** events; the bridge updates `authorized_keys`. **`nostr://`** remotes work too when the repo is mirrored here ([git-remote-nostr](https://github.com/DanConwayDev/ngit-cli)).

### SSH vs website vs MCP (they are not the same path)

Three doors into the **same** git host (`git.gittr.space`). The website is **not** sitting inside SSH.

| Door | Who uses it | How git objects move | How the repo shows up on Nostr |
| --- | --- | --- | --- |
| **SSH** (`git@git.gittr.space:…`) | You on a laptop, like GitHub | `git clone` / `git push` → `git-nostr-ssh` → bare repo | Separate: kind **30617** / **30618** (see below) |
| **HTTPS** | Browsers, **gittr-mcp**, CI | Same bare repo over HTTPS + Nostr auth headers | Same events |
| **Website** | Humans clicking around | Convenience UI on top of HTTPS/Nostr | **Push to Nostr** / Settings → SSH Keys, signed with **NIP-07**, **NIP-46 remote (Amber / bunker)**, or nsec |

**MCP already does the SSH jobs without SSH.** An agent with gittr-mcp uses HTTPS (`pushToBridge`, `createRepo`, `mergePullRequest`) and signs NIP-34 with a local `nsec`. It does **not** open an SSH session and does **not** need Settings → SSH Keys. That is the same end state as “git push + Push to Nostr”, different transport.

The website only *looks* required because older examples below used it as the easy human path:

1. **One-time SSH key** (only if you want `git@…` from a terminal): Settings → SSH Keys, **or** `gn ssh-key add`, **or** any client that publishes kind **52**. After that, clone/push never touch the website.
2. **Create / announce a repo:** website **or** `gn repo create` **or** MCP `createRepo`.
3. **Publish discovery events after a git push:** website **Push to Nostr** **or** MCP `publishRepoAnnouncement` / `publishRepoState` **or** `gn`.

Amber / NIP-46 is only involved when **you** signed those Nostr events in the browser (Settings or Push to Nostr). A NIP-07 extension is the other in-browser option. MCP/`gn` sign with a local `nsec` instead — no remote signer, no extension.

**SSH vs Code tab:** `git clone` / `git pull` over SSH or HTTPS talk to the **bridge bare repo** (`git.gittr.space`). The website Code tab loads the tree from that same mirror **and** from published NIP-34 `clone[]` / `source` URLs (forge first, then GRASP). File timestamps and tip fidelity details: [FILE_FETCHING_INSIGHTS.md](FILE_FETCHING_INSIGHTS.md). Push tip bugs / clone sidebar: [BRIDGE_PUSH_DEBUGGING.md](BRIDGE_PUSH_DEBUGGING.md).

**SSH host:** always use **`git.gittr.space`** (not `gittr.space`). Example: `git clone git@git.gittr.space:<npub>/<repo>.git`.

**A dead GitHub (or other forge) is not an SSH job.** Settings → SSH Base only changes the hostname shown in an SSH line. It does not change the repo’s source, and the next Push does not send the files there. Leaving that forge, or following another public forge that already has the same commits, is the repo page: **If this git host is gone**. Help: [When your git host goes dark](https://gittr.space/help#when-source-goes-offline). SSH is still how you push commits to `git.gittr.space`, and how you push that copy onto a new forge before the website will follow it.

The bridge subscribes to kind **52** for repository **owners** and permission targets, then writes `authorized_keys`. Publishing from Settings → SSH Keys also POSTs the event directly to the bridge so you do not wait on relays.

## Quick Start: Set Up SSH Keys

Make the key on your own computer. gittr never sees the private half.

```bash
ssh-keygen -t ed25519 -C "gittr"
```

That writes `~/.ssh/id_ed25519` (keep this) and `~/.ssh/id_ed25519.pub` (this is what you paste). A hardware key (`sk-ssh-ed25519`) is fine too. An RSA or ECDSA key you already use still works. DSA (`ssh-dss`) is refused.

`git.gittr.space` has no password. If a window asks for one, cancel it. Git tried the wrong key. Point it at this one:

```bash
GIT_SSH_COMMAND='ssh -o IdentitiesOnly=yes -i ~/.ssh/id_ed25519' git clone git@git.gittr.space:<YOUR_NPUB>/repo-name.git
```

Pick **one** way to publish the public key (all publish kind **52** for the same bridge):

1. **`gn`** (no UI): `git-nostr-cli` → `./bin/gn ssh-key add ~/.ssh/id_ed25519.pub` — see [bridge SSH guide](https://gittr.space/npub1n2ph08n4pqz4d3jk6n2p35p2f4ldhc5g5tu7dhftfpueajf4rpxqfjhzmc/gittr-git-bridge?file=SSH_GIT_GUIDE.md&branch=main)
2. **Any Nostr client** that can sign kind 52
3. **gittr.space (optional):** **Settings → SSH Keys** → **Add Key** (paste form opens under the button) → paste `~/.ssh/id_ed25519.pub` → **Add SSH Key**. The page **signs kind 52** with whatever you logged in with: **NIP-07** browser extension, **NIP-46 remote signer** (Amber, bunker, …), or nsec — approve the prompt. Then it publishes to relays and POSTs the event to the bridge so you do not wait. The list loads kind **52** from your relays (not only this browser’s cache). If GitHub is connected, public keys from `api.github.com/users/<you>/keys` are offered as fill-in suggestions. Browser “generate” is disabled (WebCrypto is not OpenSSH format); use `ssh-keygen` locally.

**Kind 52 + git relays:** Many git-only relays **reject** bare kind-52 events (“must reference an accepted repository”). Clone auth still works because Settings **POSTs the event to the bridge**. The Settings list also always queries general relays (`relay.damus.io`, `nos.lol`) so keys do not look “missing” when only git relays are configured.

**Note:** `git.gittr.space` is the **git host** (SSH/HTTPS). It is not a Nostr relay — `wss://git.gittr.space` returning 404 is expected.

## Repository URL Formats

gittr.space supports multiple formats for the owner identifier in clone URLs:

```bash
# Using npub (recommended, per NIP-34 specification) — use the npub from your repo page
git clone git@git.gittr.space:<YOUR_NPUB>/repo-name.git

# Using NIP-05 (human-readable)
git clone git@git.gittr.space:alice@example.com/repo-name.git

# Using hex pubkey (64-char)
git clone git@git.gittr.space:0000000000000000000000000000000000000000000000000000000000000001/repo-name.git
```

All three formats resolve to the same repository.

## SSH Username Compatibility

Both SSH usernames are supported for Git operations:

```bash
# Preferred (bridge host user)
git clone git-nostr@git.gittr.space:<owner-identifier>/<repo-name>.git

# Compatibility alias (GitHub-style)
git clone git@git.gittr.space:<owner-identifier>/<repo-name>.git
```

If one username fails in your local SSH config, try the other. Both map to the same bridge permission checks.

## Workflow 1: Create and Add Files via SSH

### 1.1 From a Local Source

Create a new repository and push your local files:

```bash
# 1. Create the repo (pick one: website Create repository, `gn repo create`, or MCP createRepo)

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

# 2. Create the repo (website, `gn repo create`, or MCP createRepo)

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

# 2. Create the repo (website, `gn repo create`, or MCP createRepo)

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

# 2. Create the repo (website, `gn repo create`, or MCP createRepo)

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
   - **NIP-46 remote signer** (Amber on your phone, bunker, … — same Amber flow as pairing), or
   - nsec in the browser (not recommended)
2. **MCP:** `createRepo` / `publishRepoAnnouncement` + `publishRepoState` (local `nsec`, no SSH, no Amber / NIP-46)
3. **CLI:** `gn repo create` / equivalent `gn` publish (local `nsec`)

This publishes:
- **Announcement event** (kind 30617) - Announces your repository
- **State event** (kind 30618) - Contains current repository state (branches, commits, etc.)

**Important**: 
- `git push` / MCP `pushToBridge` update the repository on the bridge server
- Announcing publishes NIP-34 events to Nostr relays **and** (on gittr) tries to mirror Git objects to `git.gittr.space`
- For **imports**, the original forge (GitHub/GitLab/Codeberg) stays the `source`; the bridge is a mirror, not the only home of the objects. Other GRASP hosts in `clone[]` are extra links/mirrors.
- Both announce + a working git host are needed for full functionality: bridge/GRASP for git operations, Nostr events for discovery
- Publishing to Nostr always requires **a signer**. On the website that is **NIP-07**, **NIP-46 remote (Amber / bunker)**, or nsec. MCP/`gn` use a local `nsec`. The website is not the only signer.

## Push Paywall Flow (Optional Per Repository)

Some repositories can require a sats payment before pushes are accepted.

How it works:
1. Repo owner sets **Push Cost (sats)** in repository settings.
2. On "Push to Nostr", gittr creates a Lightning invoice (QR + BOLT11).
3. Payer pays invoice with any wallet.
4. Server records a short-lived, **single-use** push authorization (you must use it before it expires).
5. Retry push (`git push origin main`) to continue the Git operation. **Each successful push consumes one authorization** — paying once does not cover unlimited pushes.

Notes:
- This paywall is separate from "Zap this repo" donations.
- Unused authorization expires after a short time; if expired, create/pay a new invoice.
- Repo owners can enable non-zero Push Cost after configuring either LNbits Invoice Key or Blink API Key in Settings -> Account.
- For SSH, authorization is linked to the payer pubkey + owner/repo tuple, so simultaneous payments from different users stay isolated.

## Troubleshooting

### "detected dubious ownership in repository at '/home/git-nostr/…'"

This check runs on the **server** (SSH user `git-nostr`), not on your laptop. Adding `safe.directory` locally does nothing.

Cause: bare repo owned by **root** while SSH git runs as **git-nostr**. Operators: `chown -R git-nostr:git-nostr` under `git-nostr-repositories`. `git-nostr-ssh` also sets `safe.directory=*`. The website clone API chowns after create; a repo cloned before that fix stays root-owned until the next clone/push/sync.

### "remote unpack failed: unable to create temporary object directory"

Auth and `git ls-remote` can succeed while `git push` is rejected. The server user that runs `git-receive-pack` could read the repo but could not create a temp folder inside `objects/`. That happens when the clone API (it runs as root) leaves the bare repo owned by root. After the ownership fix, retry the push. To put GitHub’s real commits back, push those commits over SSH. Do not use the website/MCP file push for that: it saves one new snapshot and drops the imported history.

### Copy Nostr backup / `https://git.gittr.space/npub1…/…` 404

NIP-34-style clone URLs use **npub**. On disk the bridge stores **hex** and should expose **`npub → hex` symlinks**. A 404 usually means the symlink is missing — not that clients should switch to hex. Operators: `migrate-npub-symlinks` / bridge ensure on announce. “Copy Nostr backup” prefers GitHub/`source` when present.

### "Permission denied (publickey)"

There is no password to fall back to. This means the public key was not accepted.

- Ensure your SSH key is added in Settings → SSH Keys
- Check that your private key is in `~/.ssh/` with correct permissions (600)
- Verify the bridge service has processed your key (may take a few seconds)
- Force a single key to avoid auth spam:
  - `GIT_SSH_COMMAND='ssh -o IdentitiesOnly=yes -i ~/.ssh/id_ed25519' git ls-remote git-nostr@git.gittr.space:<owner>/<repo>.git`
- If you see `Too many authentication failures`, your SSH agent likely offered too many keys. Use `IdentitiesOnly=yes` as shown above.
- If your IP was previously blocked by fail2ban, retry after unban/ban expiry.

### "Permission denied" (for read operations on private repos)
- Private repositories are only accessible to the owner and maintainers
- Access is determined by your **Nostr pubkey (npub)**, not your GitHub username
- If you're a maintainer on GitHub but can't access a private repo:
  - The repository owner needs to add your Nostr pubkey (npub) as a maintainer in Repository Settings → Contributors
  - Your GitHub username alone isn't enough - you need your npub explicitly added
- **Identity Mapping**: If you've done GitHub OAuth, your GitHub identity is linked to your Nostr pubkey. However, for access control, the owner must still add your npub as a maintainer.
- **CLI/API**: Same access control applies - you'll see `fatal: permission denied for read operation` if you don't have access

### "Permission denied" (for write operations)
- Only repository owners and users with WRITE or ADMIN permissions can push
- Check repository permissions in Settings → Repository → Permissions

### "push payment required for '<owner>/<repo>' (<n> sats)"
- The repository has push paywall enabled.
- If an active invoice already exists for your payer identity, SSH prints it directly as `pending invoice (BOLT11): ...`.
- If no invoice is printed, open the repository page on gittr.space and click **Push to Nostr** once to generate one.
- Pay the invoice.
- Run `git push origin main` again.
- If owner setup fails, verify Settings -> Account has either LNbits Invoice Key or Blink API Key configured.

### "push payment authorization expired"
- Previous paid authorization window has expired.
- Pay the printed pending invoice if shown, or generate/pay a new push invoice in the web UI.
- Retry `git push`.

### "Repository not found"
- Check that the repository exists on gittr
- Verify the clone URL format is correct
- If you just created the repository, wait a moment for the bridge to process it

### "Network is unreachable" (port 22)
- Verify SSH port 22 is accessible: `ssh -v git-nostr@git.gittr.space`
- Check if your network/firewall blocks port 22
- Try HTTPS clone instead: `git clone https://git.gittr.space/<owner-identifier>/<repo-name>.git` (public repos only without auth; private repos need SSH or Nostr auth headers — see [NIPS_AND_EVENT_KINDS.md](NIPS_AND_EVENT_KINDS.md))

## What the SSH connection actually uses

Checked on the live git host in December 2026:

- **Key exchange** is already hybrid post-quantum: `sntrup761x25519-sha512` (NTRU Prime plus X25519). That is what OpenSSH 9.6 on Ubuntu 24.04 offers. OpenSSH 10 prefers `mlkem768x25519-sha256` (NIST ML-KEM-768 plus X25519) when both sides have it. Your laptop can have 10 and still talk to this host; it falls back to the NTRU hybrid, which is still post-quantum. Do not “fix” that by pinning an old Diffie-Hellman list.
- **Host key** is Ed25519. SHA-1 host keys and SHA-1 `ssh-rsa` signatures are not offered.
- **Your key** should be Ed25519 (`ssh-keygen -t ed25519`) or a hardware key (`sk-ssh-ed25519`). RSA and ECDSA keys already on the account keep working. DSA (`ssh-dss`) is rejected. RSA and ECDSA signatures are the ones NIST plans to retire after 2030; there is no “decrypt old sessions later” problem for signatures, which is why new keys are the priority, not ripping out existing ones.
- **Password login is off** for this host. `git` / `git-nostr` are locked accounts on glibc (Ubuntu), so the November 2026 Alpine/musl OpenSSH password bypass (SSHole, CVE-2026-123158) does not apply here. Password login stays off anyway, because those accounts have a real shell and the git-only limit lives on the public-key line.
- **gittr-mcp does not open SSH.** Agents use HTTPS. Nothing in the MCP has to change for these SSH incidents.
- **Java4Shell** (CVE-2026-114938, November 2026, often mentioned next to the older Log4Shell / “java2shell” names) is a bug in Java’s Base64 decoder. The git host does not run Java. The only Java in this repo is the Android APK build on GitHub, which must use a current Temurin 17 (17.0.21.1 or newer) or 21.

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
- ⚠️ **nsec in the browser**: If you must, use a dedicated browser profile — MCP/`gn` can keep the nsec in a keys file on the machine running the agent instead
