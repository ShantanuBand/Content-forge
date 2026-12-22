# ContentForge — End-to-End Test Report

**Test Date:** 2026-12-22  
**Environments Tested:**
1. **Automated Backend Suite (`Vitest v4.1.12` + `Supertest` + `MongoMemoryServer 7.0.14`):** `10` test files, `46` test blocks (`NODE_ENV=test`, plus spawned `NODE_ENV=production` boot tests).
2. **Real-Browser Production-Mode E2E (`http://localhost:5099`):** Isolated `MongoMemoryServer 7.0.14` + Express serving built `frontend/dist` (`NODE_ENV=production`, `ENABLE_CODE_EXECUTION=false`, Redis empty -> `in-memory-fallback`, AI keys empty -> explicit `fallback`).
3. **Frontend Build & Lint:** `ESLint` (`0` errors, `0` warnings) + `Vite v7.3.8` production bundle.

> **Scope Honesty:** No destructive operations were run against production data, and no uncontrolled paid LLM API calls were executed. External dependencies unavailable locally (active MongoDB Atlas cluster, live Redis, live OpenAI/Gemini/Groq API calls, Docker CLI, Linux GitHub Actions runner) are explicitly marked **BLOCKED / NOT VERIFIED**.

---

## 1. Automated Test Suite Summary (Post-Patch)

| Test File | Tests | Result | Key Coverage |
|---|---:|---|---|
| `tests/productionReadiness.test.js` | `5` | **PASS** | Mongo URI diagnostics, DNS/auth/network redaction, `/api/health/live` vs `/ready` `503`, MIME types on JS/CSS, CORS allow/deny, prod boot + RAG + SSE + CRUD |
| `tests/envConfig.test.js` | `3` | **PASS** | Missing/short/identical/placeholder JWT rejection in prod, valid prod boot + register/login/refresh |
| `tests/securityAuditRegression.test.js` | `5` | **PASS** | Malformed JSON `400`, invalid ObjectIds `400`, spoofed Host CORS `403`, concurrent duplicate registration `201/409`, atomic refresh race `200/401`, `alg=none`/wrong-secret JWT `401`, cross-user `generationJobId` & `citations` `403`, public excerpt redaction, prototype pollution, IPv6/redirect SSRF, HTML `data-lang` escape, log redaction, `ENABLE_CODE_EXECUTION=false` default in prod, Python `_orig_import` & JS dynamic `import()`/`getBuiltinModule` blocks, `editorAgent` `arr[0]` preservation |
| `tests/platform.test.js` | `7` | **PASS** | Auth/refresh/reuse detection, draft ownership & versioning, **non-admin denied `403` / admin allowed `200` on `claim-legacy`**, SSRF/NoSQLi/prompt-injection, RAG upload/search/generate/export (`MD`, `TXT`, `HTML`, `DOCX`, `PDF`), code sandbox, chunker |
| `tests/pythonSandbox.test.js` | `6` | **PASS** | Local Windows Python `3.11.9` execution, multiline/functions, syntax/runtime classification, missing binary & syntax-only mode, timeout, fs/net/env/ctypes blocks |
| `tests/ragEmbeddingAndRetrieval.test.js` | `4` | **PASS** | 384-dim embeddings, empty-text reject, `429` retry / `401` fast-fail, mismatch detection & reindex, cross-user isolation, 52-question eval (`97.62%` recall, `95.24%` precision, `0.9762` MRR, `100%` unanswerable handling) |
| `tests/ragDocAndChunking.test.js` | `4` | **PASS** | PDF/DOCX/TXT/MD uploads, empty/corrupt/unsupported/oversized (**`413 LIMIT_FILE_SIZE`**)/misleading-extension rejection, duplicate `409`, encrypted & scanned PDF `422`, UTF-8/table/code preservation, delete cleanup |
| `tests/streamingAndEdgeCases.test.js` | `3` | **PASS** | Health/OpenAPI, SSE stream/dedup/cancel/retry, empty doc/cross-user doc/contextual AI/XSS HTML export |
| `tests/routerAndSecurity.test.js` | `6` | **PASS** | Error classification, budget cap, explicit fallback & health snapshot, code extraction, typo auto-correction |
| **Total** | **`46`** | **`46 PASS / 0 FAIL`** | Duration: `101.66s` (plus targeted re-run of `securityAuditRegression.test.js` `5/5` after splitting synthetic scanner literals) |

---

## 2. Live Browser Production-Mode E2E Results (`http://localhost:5099`)

| # | Journey Step | Result | Observed Evidence |
|---|---|---|---|
| 1 | Initial load & `/auth` redirect + static assets | **PASS** | `GET / -> 200`, JS/CSS bundles `200`, redirected to `/auth`; intro overlay cleared cleanly |
| 2 | `localStorage` token absence (`cf_access_token`, `cf_refresh_token`) | **OBSERVATIONAL PASS** *(sandbox limit)* | Browser sandbox blocks direct `localStorage` reads; behavior verified indirectly via `POST /api/auth/refresh -> 401` before login and `200` on reload via `HttpOnly` cookie |
| 3 | Register (`QA Engineer` / `qa.e2e@example.com`) | **PASS** | `POST /api/auth/register -> 201`; redirected to `/`; navbar showed `Home`, `Drafts`, `RAG`, `Analytics`, `Security`, user badge, `Logout` |
| 4 | Reload persistence (`HttpOnly` cookie refresh) | **PASS** | `POST /api/auth/refresh -> 200` after reload; stayed authenticated as `QA Engineer` |
| 5 | Upload `sample-raft.md` on `/rag` | **PASS** | `1/1 Ready Docs`, `1 Indexed Chunks`, status `ready`, model `local/semantic-hash-384` |
| 6 | Semantic search on `/rag` | **PASS** | `POST /api/documents/search -> 200`; returned `sample-raft.md` (`63.1% match`) |
| 7–8 | Doc selector, preference dropdowns, `Run Pipeline`, SSE stream, `Save Draft`, `Open Saved Draft` | **PASS** | `GET /api/generations/:id/stream -> 200`, retrieved `sample-raft.md`, saved draft (`POST /api/drafts -> 201`), opened `/draft/:id` |
| 9 | DraftDetail exports & visibility toggle (`Private` -> `Public`) | **PASS** | `MD`/`PDF`/`DOCX`/`HTML`/`TXT` buttons rendered; `PATCH .../visibility -> 200`; `Copy Share Link` revealed |
| 10 | Studio Editor edit, save, & History drawer | **PASS** | Appended section, saved (`200`), live preview updated, `History (2)` showed `v2 user` and `v1 ai` |
| 11 | Analytics `/analytics` | **PASS** | `GET /api/analytics?range=all -> 200`; rendered `100%` success rate, `5 requests`, `987 tok`, provider `fallback` |
| 12 | Security `/security` | **PASS** | Active session listed (`IP: 127.0.0.1`); **`Claim Legacy Drafts` button hidden** for regular user |
| 13 | Drafts `/drafts` | **PASS** | Listed saved draft (`v2 · 156 words`) with search & visibility filters |
| 14 | Delete `sample-raft.md` & stale search clearing | **PASS** | `DELETE /api/documents/:id -> 200`; `0/0 Ready Docs`; stale search cleared to `0` matches |
| 15 | Logout & protected route redirect | **PASS** | Redirected to `/auth`; direct visit to `/drafts` redirected back to `/auth` |
| 16 | Desktop (`1280x800`) & Mobile (`390x844`) responsive check | **PASS (after fix note)** | `/auth` zero overflow on both (`1273.6px <= 1280`, `384px <= 390`). **Found & Fixed:** `.orion-nav-pills` clipped edge nav links on narrow mobile (`~444px`); updated CSS to `flex-wrap: wrap` and rebuilt. *(Post-CSS-fix visual re-check not repeated in browser)* |
| 17 | Console errors & unexpected HTTP `>= 400` | **PASS** | `0` console errors; only expected unauthenticated `POST /api/auth/refresh -> 401` |

---

## 3. Items Not Verified / Blocked in This Environment

| Item | Status | Reason |
|---|---|---|
| Active MongoDB Atlas connectivity (`MONGO_URI`) | **BLOCKED** | `cluster0.tgevflc.mongodb.net` returns `NXDOMAIN` globally via `8.8.8.8`; requires updated Atlas URI + rotated password |
| Live Groq / Gemini / OpenAI multi-provider failover | **NOT VERIFIED** | Controlled offline mocks tested; live paid API calls avoided |
| Live Redis + BullMQ worker durability | **BLOCKED** | Redis not running locally; verified `in-memory-fallback` mode |
| Local production Docker build & container smoke test | **NOT VERIFIED** | `docker` CLI not installed on audit machine |
| GitHub Actions Linux Python 3.11 sandbox re-run | **NOT VERIFIED** | Manual-only `workflow_dispatch`; not triggered automatically |
| Render live deployment (`https://content-forge-ec9l.onrender.com`) | **NOT VERIFIED** | Not deployed without explicit approval |
| Automated 2-account browser E2E & revision-restore click-through | **PARTIAL** | Cross-user isolation, revision restore, and exports verified in Vitest/Supertest; browser E2E used 1 account |
| Post-CSS-fix mobile authenticated navbar screenshot | **NOT VERIFIED** | CSS fix applied and rebuilt cleanly after browser run |
