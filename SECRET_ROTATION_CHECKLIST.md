# ContentForge — Secret Rotation Checklist (P0 Security Incident)

> **Severity:** P0 — Compromised Credentials in Git History  
> **Repository:** `https://github.com/ShantanuBand/Content-forge.git` (`main`)  
> **Exposure Commit:** `5aa048b` (`2026-01-03` — *"Initial clean commit (env ignored)"*)  
> **Exposed File / Blob:** `backend/.env` (Git blob `5ba5f14c`) — later deleted from HEAD in `41ad3ea` (`2026-07-25`), **still present in Git history and remote GitHub objects**.  
> **Important:** Deleting a file from the latest commit **does NOT** remove it from Git history. Rewriting Git history **does NOT** replace credential rotation. Treat every credential below as **compromised**.

---

## 1. Compromised & Rotation-Required Credentials

| # | Credential Type | Affected File & Commit | Redacted Identifier | Match with Current Local `.env` | Required Action | Status |
|---|---|---|---|---|---|---|
| 1 | **MongoDB Atlas URI / DB User Password** (`MONGO_URI`) | `backend/.env` in commit `5aa048b` (blob `5ba5f14c`) | `mongodb+srv://<redacted>@cluster0.tgevflc.mongodb.net` (`len=116`, URI `sha256:bbab7af0`, password `sha256:af05df9c`) | **EXACT MATCH** to current local `backend/.env` | **Rotate password immediately** in MongoDB Atlas (AND verify active cluster hostname — `cluster0.tgevflc.mongodb.net` currently fails DNS SRV on `8.8.8.8` with `NXDOMAIN`) | `[ ] PENDING USER ACTION` |
| 2 | **Groq API Key** (`GROQ_API_KEY`, historical) | `backend/.env` in commit `5aa048b` (blob `5ba5f14c`) | `gsk_...EV` (`len=56`, `sha256:326b73eb`) | **Different** from current local `backend/.env` (`sha256:2c5cd760`) | Confirm key `sha256:326b73eb` is **revoked/deleted** in Groq Console; inspect usage logs for anomalous traffic | `[ ] PENDING USER ACTION` |
| 3 | **Groq API Key** (`GROQ_API_KEY`, current local) | Local `backend/.env` only (gitignored, not in HEAD or history) | `gsk_...` (`len=56`, `sha256:2c5cd760`) | Active local key | Verify in Groq Console it is restricted/current; rotate if previously shared or copied to Render/logs | `[ ] RECOMMENDED CHECK` |
| 4 | **JWT Access Secret** (`JWT_ACCESS_SECRET`) | Not found in Git history (only unset in local `backend/.env`) | Generate fresh `>= 32` char secret (recommended 48 random bytes hex) | Ephemeral in dev | Generate & set strong unique secret in Render Production Environment (**invalidates all existing sessions**) | `[ ] PENDING USER ACTION` |
| 5 | **JWT Refresh Secret** (`JWT_REFRESH_SECRET`) | Not found in Git history (only unset in local `backend/.env`) | Generate distinct `>= 32` char secret (recommended 48 random bytes hex) | Ephemeral in dev | Generate & set distinct strong secret in Render Production Environment (**invalidates all refresh sessions**) | `[ ] PENDING USER ACTION` |
| 6 | **Gemini / OpenAI / Redis / Render / GitHub Tokens** | None found in Git history or working tree (4,849 unique blobs scanned) | N/A | Not set in local `backend/.env` | Rotate if ever pasted into Render/CI/external tools | `[x] NOT EXPOSED IN GIT` |

---

## 2. Exact Provider Rotation Instructions

### A. MongoDB Atlas (`MONGO_URI` & Database User Password)
1. Log in to **MongoDB Atlas** -> select your project.
2. **Verify active cluster hostname** (DNS check against `8.8.8.8` returned `Non-existent domain` for `_mongodb._tcp.cluster0.tgevflc.mongodb.net`).
   - Confirm whether `cluster0.tgevflc` was deleted, paused, or recreated under a new cluster name.
3. Go to **Database Access** -> edit the exposed database user (or create a new least-privilege user with `readWrite` strictly on the `contentforge` database, and delete the old user).
4. Generate a new strong password (URL-encode special characters if any: `@`, `:`, `/`, `#`, `%`, `?`).
5. Review **Database Access** logs / **Activity Feed** for unexpected connections.
6. Go to **Network Access**: keep restrictions as tight as feasible. (Render free web services use dynamic outbound IPs unless static outbound IPs are enabled; if you must allow `0.0.0.0/0`, combine with strong rotated credentials and least-privilege DB role.)
7. Update `MONGO_URI` in:
   - Local `backend/.env` (never commit!).
   - Render Dashboard -> **Environment** -> `MONGO_URI`.

### B. Groq API Key (`GROQ_API_KEY`)
1. Log in to [Groq Console](https://console.groq.com/keys).
2. Locate and **Delete / Revoke** the key exposed in commit `5aa048b` (ending in `EV`, `sha256:326b73eb`).
3. Review **Usage / Billing / API Logs** for unexpected spikes or models since `2026-01-03`.
4. If needed, create a new API key and update:
   - Local `backend/.env` (`GROQ_API_KEY=...`).
   - Render Dashboard -> **Environment** -> `GROQ_API_KEY`.

### C. JWT Secrets (`JWT_ACCESS_SECRET` & `JWT_REFRESH_SECRET`)
Generate **two distinct** cryptographically random secrets locally (never commit them):
```bash
node -e "console.log('ACCESS=' + require('crypto').randomBytes(48).toString('hex'))"
node -e "console.log('REFRESH=' + require('crypto').randomBytes(48).toString('hex'))"
```
Set both in Render Dashboard -> **Environment** (and optionally in local `backend/.env`).
- Rotating these secrets immediately invalidates all previously issued JWT access tokens and refresh tokens.
- If rotating an already-live deployment, also revoke stored records in the MongoDB `refreshtokens` collection (after explicit backup/approval) or let users re-authenticate.

---

## 3. Git History Cleanup Plan (DO NOT RUN WITHOUT EXPLICIT APPROVAL)

> **Prerequisite:** Rotate ALL exposed credentials **first** (Section 2). Rewriting Git history does NOT undo exposure to anyone who cloned, forked, or cached the repository.

Commit `5aa048b` also committed `backend/node_modules/` (deleted in `b18a7a9`), which is why the repo history contains 4,849 blobs.

When you **explicitly approve** rewriting history:

1. **Back up the current repository** into a separate folder outside the workspace:
   ```bash
   git clone --mirror https://github.com/ShantanuBand/Content-forge.git content-forge-backup.git
   ```
2. **Install `git-filter-repo`** (e.g. `pip install git-filter-repo` or OS package manager).
3. **Clone a fresh mirror** for cleanup and strip `backend/.env` (and optionally `backend/node_modules/`):
   ```bash
   git clone --mirror https://github.com/ShantanuBand/Content-forge.git content-forge-clean.git
   cd content-forge-clean.git
   git filter-repo --invert-paths --path backend/.env --path backend/node_modules/
   ```
4. **Verify removal locally** (must output zero hits for `backend/.env`):
   ```bash
   git log --all --stat -- backend/.env
   ```
   Re-run the secret scanner against the rewritten mirror before pushing.
5. **Coordinate with collaborators** (if any) and **force-push only after explicit approval**:
   ```bash
   git push --force --all origin
   git push --force --tags origin
   ```
6. **Request GitHub cache/object GC** via GitHub Support if the repository is public or exposed PR refs cached the old commit SHA.
7. **Enable GitHub Secret Scanning & Push Protection** in **Settings -> Code security and analysis**.

---

## 4. Ongoing Prevention Controls Added Locally

- Updated [`.gitignore`](file:///c:/Users/HP/Desktop/content-Pilot/.gitignore) and [`.dockerignore`](file:///c:/Users/HP/Desktop/content-Pilot/.dockerignore) to block `.env*`, private keys, credential JSONs, DB dumps, logs, temp uploads, and local helper scripts (allowing only `*.env.example`).
- Added portable pre-commit secret scanning hook: [`.githooks/pre-commit`](file:///c:/Users/HP/Desktop/content-Pilot/.githooks/pre-commit) and [`.githooks/scan-staged.mjs`](file:///c:/Users/HP/Desktop/content-Pilot/.githooks/scan-staged.mjs).
  - Activate locally with: `git config core.hooksPath .githooks`
  - **Limitation:** Local hooks can be bypassed (`git commit --no-verify`). Always pair with **GitHub Secret Scanning & Push Protection**.
- Expanded Pino log redaction and `redactSensitiveText()` in [`backend/config/logger.js`](file:///c:/Users/HP/Desktop/content-Pilot/backend/config/logger.js).
- Changed Gemini embedding calls to send the API key via `x-goog-api-key` header instead of URL query string (`?key=...`).
