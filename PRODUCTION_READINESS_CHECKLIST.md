# ContentForge — Production Readiness Checklist

**Last Updated:** 2026-12-22  
**Overall Verdict:** **NOT YET READY FOR PRODUCTION DEPLOYMENT** — Codebase & automated local verification are green, **but P0/P1 external blockers require user action** before deploying.

---

## 1. Blockers Requiring User Action (MUST Resolve Before Push/Deploy)

- `[ ]` **BLOCKED (P0):** Revoke/confirm revoked historical `GROQ_API_KEY` (`sha256:326b73eb`) exposed in commit `5aa048b`.
- `[ ]` **BLOCKED (P0):** Rotate **MongoDB Atlas** database user password (`sha256:af05df9c`) exposed in commit `5aa048b`.
- `[ ]` **BLOCKED (P1):** Replace dead/invalid `MONGO_URI` cluster hostname (`cluster0.tgevflc.mongodb.net` -> `NXDOMAIN` on `8.8.8.8`) with an active Atlas cluster URI.
- `[ ]` **BLOCKED (P1):** Generate and set two distinct `>= 32`-char secrets (`JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`) in Render Environment.
- `[ ]` **APPROVAL GATE:** Decide whether to execute `git-filter-repo` history cleanup (and force-push) using [`SECRET_ROTATION_CHECKLIST.md`](file:///c:/Users/HP/Desktop/content-Pilot/SECRET_ROTATION_CHECKLIST.md).
- `[ ]` **APPROVAL GATE:** Review `git status` and approve committing/pushing changes (do NOT push before approval).
- `[ ]` **NOT VERIFIED:** Confirm Render Auto-Deploy is disabled if pushing source only, and manually verify Render env vars (`ENABLE_CODE_EXECUTION=false`, `CORS_ORIGINS=https://content-forge-ec9l.onrender.com`).
- `[ ]` **NOT VERIFIED:** Run local `docker build -t contentforge:prod .` or manual GitHub Actions `workflow_dispatch` (Docker CLI is not installed on this machine).

---

## 2. Verified Requirements (Completed Locally)

- `[x]` Secret scan completed across all 4,849 unique Git blobs & 132 working-tree files (**0 real secrets in HEAD/WT**).
- `[x]` `.gitignore` and `.dockerignore` hardened; `.githooks/pre-commit` + `scan-staged.mjs` added.
- `[x]` GitHub Actions CI (`.github/workflows/ci.yml`) confirmed manual-only (`workflow_dispatch`).
- `[x]` `JWT` secret validation fails fast in `NODE_ENV=production` on missing/short/identical/placeholder secrets.
- `[x]` `HS256` pinned, timing-equalized login, atomic refresh rotation, token reuse detection, `HttpOnly` cookie refresh only (no tokens in `localStorage`), cross-tab logout signal.
- `[x]` Strict user ownership enforced across drafts, legacy claim (`admin` only), `generationJobId`, `citations`, documents, chunks, jobs, SSE, exports, and public shares (private excerpts redacted).
- `[x]` Centralized error handler returns `400`/`409`/`413`/`503` accurately without leaking stack traces in prod.
- `[x]` `ENABLE_CODE_EXECUTION` defaults to **`false` in `production`**, `Dockerfile`, and `docker-compose.yml`.
- `[x]` Subprocess sandbox escape bugs patched for dev/test (`_orig_import`, dynamic `import()`, `process.getBuiltinModule`, POSIX `rlimit`).
- `[x]` SSRF redirect validation fixed per hop + IPv6 bracket stripping + prototype pollution guard + XML delimiter escaping + HTML `data-lang` quote escape + PDF code-block font fix + `editorAgent` `arr[0]` preservation.
- `[x]` Gemini embedding API key moved from URL query string to `x-goog-api-key` header.
- `[x]` Expanded Pino & regex secret redaction in `backend/config/logger.js`.
- `[x]` Scoped `/api` CORS with trusted same-origin host validation; static assets never blocked; missing `index.html` returns `503`.
- `[x]` Health probes separated: `/api/health/live` (`200`), `/api/health` (`ok`/`degraded`), `/api/health/ready` (`200`/`503`).
- `[x]` `npm audit fix --ignore-scripts` applied safely: Backend `18 -> 12` vulns, Frontend `24 -> 2` vulns (remaining breaking upgrades documented in `SECURITY_AUDIT_REPORT.md`).
- `[x]` All `10/10` backend Vitest suites (**`46/46`** tests) passed; `securityAuditRegression.test.js` (`5/5`) passed with 0 scanner hits.
- `[x]` Frontend ESLint (`0` errors, `0` warnings) & Vite `v7.3.8` build succeeded; live-browser E2E passed (`http://localhost:5099`).
- `[x]` RAG 52-question evaluation measured (`97.62%` Recall, `95.24%` Precision, `0.9762` MRR, `100%` unanswerable handling, `0` cross-user leakage, local hash embeddings).

---

## 3. Open Post-Launch / Maintenance Recommendations

- Plan breaking upgrades for **`mongoose@9`** (patches `mongodb` driver CVEs) and **`react-router-dom@7`** (patches `react-router` CVEs).
- Monitor `cheerio` / `swagger-jsdoc` releases for non-breaking transitive patches.
- Consider disabling or gating `Launch Instant Workspace Session` on public Render production deployments.
- Add `OPENAI_API_KEY` or `GEMINI_API_KEY` + run `reindexUserDocuments()` to upgrade from deterministic `local/semantic-hash-384` to dense neural embeddings (plus run RAGAS faithfulness eval).
- Add a real Redis instance (`REDIS_URL`) if durable background jobs across restarts are required.
- Add password reset, email verification, and MFA if targeting external multi-tenant production users.
- Upgrade Node.js locally from `v20.20.1` to `24 LTS` to match `engines`, `.nvmrc`, `Dockerfile`, and CI.
