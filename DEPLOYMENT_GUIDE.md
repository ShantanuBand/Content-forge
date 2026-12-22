# ContentForge — Deployment Guide & Environment Variable Reference

> **Status Note:** Do NOT push, deploy, or trigger GitHub Actions automatically. Follow this checklist manually **only after** completing [`SECRET_ROTATION_CHECKLIST.md`](file:///c:/Users/HP/Desktop/content-Pilot/SECRET_ROTATION_CHECKLIST.md).

---

## 1. Complete Environment Variable Inventory

All variable names below match the actual source code in [`backend/config/env.js`](file:///c:/Users/HP/Desktop/content-Pilot/backend/config/env.js) and [`frontend/vite.config.js`](file:///c:/Users/HP/Desktop/content-Pilot/frontend/vite.config.js).

| Variable Name | Purpose | Required / Optional | Dev Format | Production Format | Validation / Behavior When Missing | Used In |
|---|---|---|---|---|---|---|
| `NODE_ENV` | Runtime mode (`development`, `test`, `production`) | Required in prod | `development` | `production` | Zod enum; defaults to `development` | `env.js`, `logger.js`, `authController.js`, `authService.js`, `errorHandler.js`, `rateLimiters.js`, `queueService.js`, `healthRoutes.js`, `server.js` |
| `PORT` | HTTP listen port | Optional (Render injects) | `5000` | `8080` (or Render `$PORT`) | Coerced positive int; defaults to `5000` | `server.js` |
| `LOG_LEVEL` | Pino log verbosity | Optional | `debug` | `info` | Enum; `silent` in test, `info` in prod | `logger.js` |
| `MONGO_URI` | MongoDB / Atlas connection string | Required for core features | `mongodb://localhost:27017/contentforge` | `mongodb+srv://<user>:<url-encoded-pass>@<active-cluster>.mongodb.net/contentforge?retryWrites=true&w=majority` | Scheme & hostname validated; when missing/unreachable, `/api/health/live` stays `200`, `/api/health/ready` returns `503`, DB routes return `503 DATABASE_UNAVAILABLE` | `server.js`, `dbService.js` |
| `JWT_ACCESS_SECRET` | Signs HS256 access tokens | **MANDATORY in prod** | Optional (ephemeral generated) | Random `>= 32` chars (recommend 48-byte hex) | **Process exits code 1 in prod** if missing, `< 32` chars, equal to refresh secret, or placeholder | `env.js`, `auth.js`, `authService.js` |
| `JWT_REFRESH_SECRET` | Signs HS256 refresh tokens | **MANDATORY in prod** | Optional (ephemeral generated) | Distinct random `>= 32` chars (recommend 48-byte hex) | **Process exits code 1 in prod** if missing, `< 32` chars, equal to access secret, or placeholder | `env.js`, `authService.js` |
| `JWT_ACCESS_EXPIRES_IN` | Access token TTL | Optional | `15m` | `15m` | String; defaults to `15m` | `authService.js` |
| `JWT_REFRESH_EXPIRES_DAYS` | Refresh token & cookie TTL (days) | Optional | `7` | `7` | Positive int; defaults to `7` | `authService.js`, `authController.js` |
| `CORS_ORIGINS` | Comma-separated allowed origins for `/api` | Recommended in prod | `http://localhost:5173,http://localhost:5000` | `https://content-forge-ec9l.onrender.com` | Trailing slashes stripped; unauthorized `Origin` returns `403 CORS_FORBIDDEN` (static assets unaffected) | `env.js`, `app.js` |
| `RENDER_EXTERNAL_URL` | Render-injected HTTPS base URL | Optional (auto on Render) | *(empty)* | `https://content-forge-ec9l.onrender.com` | Added automatically to `CORS_ORIGIN_LIST` and trusted same-origin host check | `env.js`, `app.js` |
| `GROQ_API_KEY` | Groq LLM API key (`gsk_...`) | Optional | `gsk_...` or empty | `gsk_...` | If unset/invalid, router skips Groq and falls back to other providers or explicit `fallback` template | `providerRouter.js` |
| `GEMINI_API_KEY` | Google Gemini API key (`AIza...`) | Optional | `AIza...` or empty | `AIza...` | Aliased into `env.GEMINI_KEY` (sent via `x-goog-api-key` header for embeddings) | `env.js`, `providerRouter.js`, `embeddingService.js` |
| `GOOGLE_API_KEY` | Alias for `GEMINI_API_KEY` | Optional | *(empty)* | *(empty)* | Used if `GEMINI_API_KEY` is unset | `env.js` |
| `OPENAI_API_KEY` | OpenAI API key (`sk-...`) | Optional | `sk-...` or empty | `sk-...` | Used for chat routing & `text-embedding-3-small` embeddings | `providerRouter.js`, `embeddingService.js` |
| `REDIS_URL` | Redis URL for BullMQ durable queues | Optional | `redis://127.0.0.1:6379` or empty | `rediss://...` or empty | When empty/unreachable, uses explicit `in-memory-fallback` (NOT durable across restarts) | `queueService.js` |
| `USE_ATLAS_VECTOR_SEARCH` | Enables MongoDB Atlas `$vectorSearch` | Optional | `false` | `false` (free tier) or `true` (with index) | Boolean (`=== "true"`); falls back to in-process cosine + lexical hybrid search | `vectorSearchService.js`, `healthRoutes.js` |
| `ATLAS_VECTOR_INDEX_NAME` | Atlas vector index name | Optional | `document_chunks_vector_index` | `document_chunks_vector_index` | String default | `vectorSearchService.js` |
| `EMBEDDING_MODEL` | Declared in schema/template | Optional (unused at runtime) | `Xenova/all-MiniLM-L6-v2` | *(note: currently unused; runtime selects OpenAI/Gemini/`local/semantic-hash-384`)* | Documented limitation | `env.js` |
| `EMBEDDING_DIMENSIONS` | Vector dimensions | Optional | `384` | `384` | Positive int; must match stored chunks | `embeddingService.js` |
| `AI_GENERATION_BUDGET_USD` | Per-job spending cap (USD) | Optional | `0.50` | `0.50` | Non-negative number; stops routing if exceeded | `providerRouter.js` |
| `ENABLE_CODE_EXECUTION` | Enables subprocess JS/Python execution | Optional | `true` (default in dev/test) | **`false` (default in prod!)** | **Defaults to `false` in `NODE_ENV=production`** unless explicitly `"true"`. Keep `false` on Render for syntax-only validation. | `env.js`, `codeValidator.js`, `healthRoutes.js` |
| `CODE_EXEC_TIMEOUT_MS` | Subprocess timeout (ms) | Optional | `3000` | `3000` | Positive int | `codeValidator.js` |
| `CODE_EXEC_MAX_MEMORY_MB` | JS/Python memory limit (MB) | Optional | `64` | `64` | Positive int | `codeValidator.js` |
| `PYTHON_EXECUTABLE` | Explicit Python 3.11+ path | Optional | *(empty)* | *(empty)* | Auto-resolves `python3`/`python` from `PATH` | `codeValidator.js` |
| `MAX_UPLOAD_SIZE_MB` | Max upload size per document | Optional | `10` | `10` | Positive number; exceeding returns HTTP `413 LIMIT_FILE_SIZE` | `documentRoutes.js`, `errorHandler.js` |
| `VITE_API_TARGET` | Dev-only Vite proxy target (never exposed in bundle) | Optional (dev only) | `http://127.0.0.1:5000` | *(not used in prod)* | Defaults to `http://127.0.0.1:5000` | `frontend/vite.config.js` |

---

## 2. Local Development Setup

```bash
# 1. Backend
cd backend
cp .env.example .env
# Edit backend/.env with your local or rotated Atlas MONGO_URI, optional GROQ_API_KEY, etc.
npm ci --ignore-scripts
npm run dev

# 2. Frontend (separate terminal)
cd frontend
npm ci --ignore-scripts
npm run dev
# Opens http://localhost:5173 (proxies /api -> http://127.0.0.1:5000)

# 3. Activate local pre-commit secret hook (recommended)
git config core.hooksPath .githooks
```

---

## 3. Docker Production Build & Run

> **Note:** Docker CLI was not installed in the audit machine environment; verify the image build locally on a machine with Docker or via the manual `docker-verify` job in `.github/workflows/ci.yml`.

```bash
# 1. Prepare root .env (NEVER commit!)
cp .env.example .env
# Set strong distinct JWT_ACCESS_SECRET and JWT_REFRESH_SECRET in .env
# Docker Compose fails fast if either JWT secret is missing.

# 2. Full stack (App + MongoDB 7 + Redis 7)
docker compose up --build

# 3. Standalone production container build check
docker build -t contentforge:prod .
docker run --rm -p 8080:8080 \
  -e NODE_ENV=production \
  -e MONGO_URI="mongodb+srv://<user>:<pass>@<active-cluster>.mongodb.net/contentforge" \
  -e JWT_ACCESS_SECRET="<random-48-byte-hex-1>" \
  -e JWT_REFRESH_SECRET="<random-48-byte-hex-2>" \
  -e CORS_ORIGINS="http://localhost:8080" \
  -e ENABLE_CODE_EXECUTION=false \
  contentforge:prod
```

- **Non-root user:** Runs as `appuser:appgroup`.
- **Healthcheck:** `wget -qO- http://localhost:8080/api/health/ready` (returns `200` only when MongoDB is connected; `503` otherwise).
- **Secret exclusion:** `.dockerignore` blocks `.env*`, keys, logs, backups, tests, and local helper scripts from Docker build context and layers.
- **No build-arg secrets:** Secrets are injected exclusively at container runtime via `-e` / Render env vars.

---

## 4. MongoDB Atlas Configuration

1. Fix the DNS SRV issue (`querySrv ENOTFOUND _mongodb._tcp.cluster0.tgevflc.mongodb.net`): confirm your active Atlas cluster hostname (or copy the fresh URI via **Atlas -> Connect -> Drivers -> Node.js**).
2. Create/rotate a least-privilege database user (`readWrite` on `contentforge`).
3. Add outbound IP allowlist entries in **Network Access** (for Render free tier without static egress IP, `0.0.0.0/0` may be required; document the trade-off and enforce strong credentials).
4. Optional Atlas Vector Search: Only set `USE_ATLAS_VECTOR_SEARCH=true` after creating a 384-dim cosine vector index named `document_chunks_vector_index` on `documentchunks.embedding` with filter fields `userId` and `documentId`.

---

## 5. Render Manual Deployment Checklist

1. **Disable Auto-Deploy** in Render Service -> **Settings -> Build & Deploy -> Auto-Deploy = No** (if you want pushes to GitHub to stay non-deploying).
2. **Runtime:** Docker (`./Dockerfile` at repo root).
3. **Health Check Path:** `/api/health/ready` (strict DB readiness) — or `/api/health/live` if you prefer process liveness checks during transient DB blips.
4. **Required Environment Variables in Render:**
   - `NODE_ENV=production`
   - `PORT=8080` (or leave Render default)
   - `MONGO_URI=<rotated active Atlas URI>`
   - `JWT_ACCESS_SECRET=<unique 48-byte hex>`
   - `JWT_REFRESH_SECRET=<different 48-byte hex>`
   - `CORS_ORIGINS=https://content-forge-ec9l.onrender.com`
   - `ENABLE_CODE_EXECUTION=false` *(keep `false` on Render — subprocess execution is not microVM-isolated!)*
   - Optional: `GROQ_API_KEY`, `GEMINI_API_KEY`, `OPENAI_API_KEY`, `REDIS_URL`, `USE_ATLAS_VECTOR_SEARCH=false`.
5. **Post-deploy verification:**
   - `GET /api/health/live` -> `200 {"status":"alive"}`
   - `GET /api/health/ready` -> `200 {"status":"ready","database":"connected"}`
   - Confirm `/` serves `index.html` (`200`), `/assets/*.js` returns `application/javascript` (`200`), `/assets/*.css` returns `text/css` (`200`).
   - Confirm `Origin: https://evil.example.com` on `/api/health/live` returns `403 CORS_FORBIDDEN`.
   - Confirm registration, login, page refresh (`HttpOnly` cookie), RAG upload/search, generation, editing, export, and logout work cleanly.

---

## 6. GitHub Actions Configuration

[`.github/workflows/ci.yml`](file:///c:/Users/HP/Desktop/content-Pilot/.github/workflows/ci.yml) uses **`on: workflow_dispatch:` ONLY** — normal `git push` and PR events will **NOT** trigger CI automatically. Trigger runs manually from the **Actions** tab when desired.
