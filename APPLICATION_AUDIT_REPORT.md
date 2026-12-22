# ContentForge — Application Architecture & Audit Report

**Audit Date:** 2026-12-22  
**Repository:** `c:\Users\HP\Desktop\content-Pilot` (`main`, Node.js `>=24` targeted in engines/CI; local host runs `v20.20.1` + Python `3.11.9`)

---

## 1. Architecture Map

```mermaid
flowchart LR
  UI["React 18 + Vite 7 SPA (frontend/src)"] -->|"REST + SSE + HttpOnly Cookie"| API["Express 4 API (backend/app.js)"]
  API --> Auth["Auth & Sessions (HS256 JWT + Rotating Refresh)"]
  API --> Drafts["Drafts, Versions & Exports (PDF/DOCX/MD/HTML/TXT)"]
  API --> KB["RAG Pipeline (Extract -> Chunk -> 384d Embed -> Search)"]
  API --> Gen["6-Agent Orchestrator (8 Stages + SSE Event Bus)"]
  Gen --> Router["Provider Router (Groq / Gemini / OpenAI / Fallback)"]
  Gen --> Code["Code Validator (Syntax-Only Default in Prod)"]
  API --> Queue["BullMQ + Redis (or In-Memory Fallback)"]
  API --> DB[("MongoDB / Mongoose 8 (11 Collections)")]
```

---

## 2. Module-by-Module Status

| Module | Key Files | Audit Status | Notes |
|---|---|---|---|
| **Entry & Server Boot** | `backend/server.js`, `backend/app.js`, `backend/config/env.js`, `backend/config/logger.js` | **STABILIZED** | Strict production JWT checks, scoped CORS with trusted same-origin guard, Helmet CSP hardening, centralized error handler (`400`/`409`/`413`/`503`), expanded log redaction. |
| **Database & Migration** | `backend/services/dbService.js`, `backend/services/migrationService.js`, `backend/models/*.js` (11 models) | **BLOCKED (ATLAS DNS)** | Schema validation, indexes, and non-destructive startup migration verified on `MongoMemoryServer 7.0.14`. Configured Atlas cluster hostname (`cluster0.tgevflc.mongodb.net`) fails global DNS SRV lookup (`NXDOMAIN`). |
| **Authentication & Sessions** | `backend/services/authService.js`, `backend/controllers/authController.js`, `backend/middleware/auth.js`, `frontend/src/context/AuthContext.jsx`, `frontend/src/services/api.js` | **VERIFIED** | `HS256` pinned, timing-equalized login, atomic refresh rotation, token reuse family revocation, matching `clearCookie`, HttpOnly cookie refresh only (no tokens in `localStorage`), cross-tab logout event. |
| **Drafts, Versioning & Public Shares** | `backend/controllers/draftController.js`, `backend/services/versionService.js`, `backend/routes/publicRoutes.js` | **VERIFIED** | Strict ownership checks, `claim-legacy` admin-only, `generationJobId` & `citations` ownership verified, public routes omit private excerpts and `userId`. |
| **Exports** | `backend/controllers/exportController.js` | **VERIFIED** | `MD`, `TXT`, `HTML`, `DOCX`, `PDF` tested. Fixed HTML `data-lang` quote escape, safe URL check, PDF code-block monospace persistence, and PDF error handler. |
| **RAG Ingestion & Search** | `backend/services/rag/*.js` | **VERIFIED (LOCAL EMBEDDINGS)** | PDF/DOCX/TXT/MD/URL extraction, magic bytes, duplicate `409` guard, page-preserving chunking, manual SSRF-validated redirects, Gemini `x-goog-api-key` header, hybrid vector/lexical search, delete cleanup. Dense neural embeddings untested live (no OpenAI/Gemini key configured). |
| **Multi-Agent Pipeline & AI Router** | `backend/services/agents/*.js`, `backend/services/ai/*.js` | **VERIFIED (FALLBACK MODE)** | 8-stage pipeline, atomic `running` lock, code-block-safe `editorAgent`, token accumulation in `codeValidationAgent`, XML delimiter escaping in `writingAgent`, circuit breaker, cost cap. Live LLM calls not executed in automated tests (no uncontrolled paid API usage). |
| **Code Validation & Sandbox** | `backend/services/code/codeValidator.js`, `backend/controllers/codeController.js` | **VERIFIED (SYNTAX-ONLY IN PROD)** | `ENABLE_CODE_EXECUTION` now defaults to `false` in `production`. Dev/test subprocess hardening fixed `_orig_import`, dynamic `import()`, `process.getBuiltinModule`, and added POSIX `rlimit`. Not a microVM boundary — keep `false` on Render. |
| **Background Queue** | `backend/queues/queueService.js` | **VERIFIED (IN-MEMORY FALLBACK)** | Added Redis `error` listener and deterministic initial BullMQ `jobId` dedupe. Live Redis not available locally; documented `in-memory-fallback` is **not durable across restarts**. |
| **Frontend SPA** | `frontend/src/*` | **VERIFIED (BUILD + LINT CLEAN)** | `0` ESLint errors/warnings. Routed previously unreachable `/analytics` & `/security`, fixed `vite.config.js` proxy port (`5050` -> `5000`), fixed `AnimatedText` `<Component>` crash, added topic preferences & doc selector to `WorkspaceDashboard`, added debounced search/pagination/unsaved warning/stale-result clearing, single-session `EditorialLoader`. |
| **CI/CD & Docker** | `.github/workflows/ci.yml`, `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `.gitignore`, `.githooks/` | **PARTIALLY VERIFIED** | CI is strictly `workflow_dispatch`. `Dockerfile` uses non-root `appuser`, `--ignore-scripts`, `ENABLE_CODE_EXECUTION=false`, `/api/health/ready` healthcheck. `docker-compose.yml` fails fast if JWT secrets unset. **Docker CLI not installed on audit machine** — container build is `NOT VERIFIED` locally. |

---

## 3. REST API Inventory

| Method | Endpoint | Auth | Ownership / Role | Status Codes |
|---|---|---|---|---|
| `GET` | `/api/health/live` | Public | None | `200` |
| `GET` | `/api/health` | Public | None | `200` (`ok` or `degraded`) |
| `GET` | `/api/health/ready` | Public | None | `200`, `503` (DB disconnected) |
| `GET` | `/api/docs`, `/api/docs.json` | Public | None | `200` |
| `POST` | `/api/auth/register` | Public | Rate limited | `201`, `400`, `409`, `429`, `503` |
| `POST` | `/api/auth/login` | Public | Rate limited | `200`, `400`, `401`, `429`, `503` |
| `POST` | `/api/auth/refresh` | Cookie/Body | Refresh token + reuse detection | `200`, `401`, `429`, `503` |
| `POST` | `/api/auth/logout` | Optional | Token hash revocation | `200`, `503` |
| `POST` | `/api/auth/logout-all` | Bearer/Cookie | Current user | `200`, `401`, `503` |
| `GET` | `/api/auth/me` | Bearer/Cookie | Current user | `200`, `401`, `404`, `503` |
| `PATCH` | `/api/auth/preferences` | Bearer/Cookie | Current user | `200`, `400`, `401`, `503` |
| `GET` | `/api/auth/sessions` | Bearer/Cookie | Current user | `200`, `401`, `503` |
| `DELETE` | `/api/auth/sessions/:sessionId` | Bearer/Cookie | Session owner | `200`, `400`, `401`, `404`, `503` |
| `GET` | `/api/drafts` (alias `/api/articles`) | Bearer/Cookie | Owner filtered | `200`, `401`, `503` |
| `POST` | `/api/drafts/claim-legacy` | Bearer/Cookie | **`admin` only** | `200`, `401`, `403`, `503` |
| `GET` | `/api/drafts/:id` | Bearer/Cookie | Owner or `public` (excerpts redacted) | `200`, `400`, `401`, `403`, `404`, `503` |
| `POST` | `/api/drafts` | Bearer/Cookie | Verifies `generationJobId` & `citations` ownership | `201`, `400`, `401`, `403`, `503` |
| `PUT` | `/api/drafts/:id` | Bearer/Cookie | Owner | `200`, `400`, `401`, `403`, `404`, `503` |
| `DELETE` | `/api/drafts/:id` | Bearer/Cookie | Owner | `200`, `400`, `401`, `403`, `404`, `503` |
| `PATCH` | `/api/drafts/:id/visibility` | Bearer/Cookie | Owner | `200`, `400`, `401`, `403`, `404`, `503` |
| `GET` | `/api/drafts/:id/versions` | Bearer/Cookie | Owner | `200`, `400`, `401`, `403`, `404`, `503` |
| `GET` | `/api/drafts/:id/versions/compare` | Bearer/Cookie | Owner | `200`, `400`, `401`, `403`, `404`, `503` |
| `POST` | `/api/drafts/:id/versions/checkpoint` | Bearer/Cookie | Owner | `201`, `400`, `401`, `403`, `404`, `503` |
| `POST` | `/api/drafts/:id/versions/:versionNumber/restore` | Bearer/Cookie | Owner | `200`, `400`, `401`, `403`, `404`, `503` |
| `GET` | `/api/documents` | Bearer/Cookie | Owner | `200`, `401`, `503` |
| `POST` | `/api/documents/upload` | Bearer/Cookie | Owner; `10 MB` limit | `201`, `400`, `401`, `409`, `413`, `422`, `503` |
| `POST` | `/api/documents/url` | Bearer/Cookie | Owner; SSRF validated per hop | `201`, `400`, `401`, `409`, `422`, `503` |
| `POST` | `/api/documents/search` | Bearer/Cookie | Owner | `200`, `400`, `401`, `503` |
| `GET` | `/api/documents/:id` | Bearer/Cookie | Owner | `200`, `400`, `401`, `403`, `404`, `503` |
| `DELETE` | `/api/documents/:id` | Bearer/Cookie | Owner | `200`, `400`, `401`, `403`, `404`, `503` |
| `GET` | `/api/generations` | Bearer/Cookie | Owner | `200`, `401`, `503` |
| `POST` | `/api/generations/start` | Bearer/Cookie | Owner; AI rate limit | `202`, `400`, `401`, `429`, `503` |
| `GET` | `/api/generations/:jobId` | Bearer/Cookie | Owner | `200`, `400`, `401`, `403`, `404`, `503` |
| `GET` | `/api/generations/:jobId/stream` | Bearer/Cookie | Owner (SSE) | `200`, `400`, `401`, `403`, `404`, `503` |
| `POST` | `/api/generations/:jobId/cancel` | Bearer/Cookie | Owner | `200`, `400`, `401`, `403`, `404`, `503` |
| `POST` | `/api/generations/:jobId/retry/:stageName` | Bearer/Cookie | Owner; AI rate limit | `202`, `400`, `401`, `403`, `404`, `409`, `429`, `503` |
| `POST` | `/api/ai/generate`, `/api/ai/contextual` | Bearer/Cookie | Owner; AI rate limit | `200`, `400`, `401`, `429`, `503` |
| `POST` | `/api/code/validate`, `/validate-markdown`, `/suggest-fix` | Bearer/Cookie | Owner (`validationId` owner check) | `200`, `400`, `401`, `403`, `404`, `429`, `503` |
| `GET` | `/api/analytics` | Bearer/Cookie | Owner | `200`, `401`, `503` |
| `GET` | `/api/export/:id?format=pdf\|docx\|md\|html\|txt` | Bearer/Cookie | Owner or `public` | `200`, `400`, `401`, `403`, `404`, `503` |
| `GET` | `/api/public/articles/:slug` | Public | Public articles only (no excerpts/userId) | `200`, `400`, `404`, `503` |

---

## 4. Unused Dependencies & Dead Code Observations

- **Unused backend dependency:** `react-markdown` in `backend/package.json` (not imported anywhere in `backend/`; left untouched to avoid churn without approval).
- **Unused frontend dependency:** `gsap` in `frontend/package.json` (not imported anywhere in `frontend/src/`).
- **Unused env var:** `EMBEDDING_MODEL` is declared in `backend/config/env.js` and `.env.example` but not referenced by `embeddingService.js`.
- **Unused UI components:** `GeneralStatsPanel.jsx`, `VerificationPanel.jsx`, `AnimatedText.jsx` (ReferenceError `<Component>` fixed in `AnimatedText.jsx`).
- **Node.js version note:** `package.json`, `.nvmrc`, `.node-version`, `Dockerfile`, and CI target Node.js `24 LTS`. The local audit machine runs Node.js `v20.20.1` (`EBADENGINE` warnings only; all tests and builds passed).
- **Missing auth features (not implemented, noted separately):** Password reset flow, email verification flow, MFA/TOTP.
- **UI polish note:** `AnalyticsPage.jsx` displays decorative animated wave SVG graphics in the "Tokens & Est. Cost" card alongside real numeric metrics; `timeline` series from `/api/analytics` is available for a real data chart in a future iteration.
