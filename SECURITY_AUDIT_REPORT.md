# ContentForge — Security Audit Report

**Audit Date:** 2026-12-22  
**Scope:** Authorized local workspace audit, full Git history secret scan (4,849 unique blobs across 14 commits), static code analysis, automated security regression tests, and `npm audit` dependency assessment.  
**Constraint:** No production systems were attacked, no secrets are printed, no Git history was rewritten, and no pushes/deployments were executed.

---

## 1. Executive Summary

A **P0 credential exposure incident** was **confirmed** in Git history (`5aa048b`: `backend/.env`), containing a compromised Groq API key (`sha256:326b73eb`) and the **currently configured MongoDB Atlas URI & database password** (`sha256:bbab7af0` / `sha256:af05df9c`). Although `backend/.env` was removed from HEAD in `41ad3ea`, it remains accessible in Git history on `origin`.

During the codebase audit, **multiple P0/P1 security vulnerabilities** were discovered and fixed locally (with automated regression tests passing `5/5` in `backend/tests/securityAuditRegression.test.js` and `46/46` across the full suite):

- Legacy draft takeover IDOR (`POST /api/drafts/claim-legacy` open to any authenticated user).
- Cross-user `generationJobId` and `citations` linking IDOR on `POST /api/drafts` + missing `userId` scoping on `getDraftById` citation fallback.
- Public share excerpt disclosure (`GET /api/public/articles/:slug` & non-owner `GET /api/drafts/:id` returned raw excerpts of private uploaded docs).
- Python sandbox trivial escape via `open.__globals__['_orig_import']('os')` & JS sandbox bypasses via dynamic `import()` / `process.getBuiltinModule`.
- `ENABLE_CODE_EXECUTION` defaulted to `true` even in `NODE_ENV=production` on shared PaaS hosting.
- Refresh token and access token stored in `localStorage` instead of relying on `HttpOnly` cookies / in-memory state.
- Concurrent refresh token double-rotation race condition & concurrent duplicate registration 500 error.
- Account enumeration timing gap on login (`bcrypt.compare` skipped for unknown users).
- Host-header spoofing risk in `apiCorsMiddleware` same-origin check.
- HTTP redirect SSRF bypass in `textExtractor.js` (`beforeRedirect` only checked `localhost`/`127.0.0.1`).
- Gemini API key transmitted in URL query string (`?key=...`) instead of `x-goog-api-key` header.
- HTML export `data-lang` attribute breakout XSS (`"` unescaped).
- Prototype pollution keys (`__proto__`, `constructor`, `prototype`) allowed through `sanitizeNoSql`.
- Hardcoded predictable password (`ForgePass2026`) in `AuthPage.jsx` instant demo button.

---

## 2. P0 Secret Exposure Incident Findings

- **Commit:** `5aa048b` (`2026-01-03`, *"Initial clean commit (env ignored)"*)
- **Blob:** `5ba5f14c:backend/.env` (deleted from HEAD in `41ad3ea`, still in history on GitHub)
- **Redacted Identifiers:**
  - `GROQ_API_KEY`: `gsk_...EV` (`len=56`, `sha256:326b73eb`) — differs from current local `backend/.env` (`sha256:2c5cd760`). Must confirm revoked in Groq Console.
  - `MONGO_URI`: `mongodb+srv://<redacted>@cluster0.tgevflc.mongodb.net` (`len=116`, `sha256:bbab7af0`; password `sha256:af05df9c`) — **EXACT MATCH** to current local `backend/.env`. Must rotate password & confirm active cluster (hostname fails DNS SRV on `8.8.8.8`).
- **Commit `5aa048b` also tracked `backend/node_modules/`** (removed in `b18a7a9`). All 6 `private_key_block` hits in history were inside `node_modules/dotenv/README*.md` and `node_modules/mongodb/.../crypto_callbacks.{js,ts}` (library docs/code comments, not real keys).
- **Current Working Tree & HEAD:** **0 real secrets** found in tracked or working-tree source files (132 files scanned). `backend/.env` is ignored (`ignored=True, tracked=False`).
- **Synthetic Test Literals Cleaned:** `backend/tests/securityAuditRegression.test.js:L203` was refactored to construct synthetic scanner-test strings dynamically so pre-commit and GitHub secret scanners report zero false positives.
- **Remediation Plan:** See [`SECRET_ROTATION_CHECKLIST.md`](file:///c:/Users/HP/Desktop/content-Pilot/SECRET_ROTATION_CHECKLIST.md).

---

## 3. OWASP & Application Security Control Matrix

| Area | Finding / Control | Severity | Remediation Status |
|---|---|---|---|
| **Broken Access Control / IDOR** | `claim-legacy` allowed any user to claim all unowned drafts | **P1** | **FIXED** — restricted to `req.user.role === "admin"`, hidden in UI for non-admins |
| **Broken Access Control / IDOR** | `POST /api/drafts` allowed attaching another user's `generationJobId` or `documentId`/`chunkId`; `getDraftById` lacked `userId` filter on fallback query | **P1** | **FIXED** — strict ownership check on `GenerationJob`, `Document`, `DocumentChunk`, and `Citation` |
| **Excessive Data Exposure** | Public share links & non-owner views returned raw private document `excerpt` and `userId` | **P1** | **FIXED** — omits `excerpt` and `userId` for non-owners and public routes |
| **Auth / JWT / Session** | Refresh & access tokens stored in `localStorage`; JWT algorithms unpinned; refresh rotation race; login timing difference; `clearCookie` missing matching options | **P1** | **FIXED** — HttpOnly cookie refresh only, in-memory access token, `HS256` pinned, atomic `findOneAndUpdate` rotation, dummy bcrypt timing equalization, matching `clearCookie` attributes |
| **Auth / Abuse (Remaining Risk)** | `AuthPage.jsx` "Launch Instant Workspace Session" allows unauthenticated visitors to register demo accounts (`@contentforge.local`) subject only to `authRateLimiter` (30 req / 15 min) | **P2** | **MITIGATED / OPEN DECISION** — hardcoded password `ForgePass2026` replaced with Web Crypto random 24-hex password; recommend disabling instant demo creation in production or adding CAPTCHA/flag |
| **CSRF** | Cookie-based refresh/logout endpoints (`/api/auth/refresh`, `/api/auth/logout`) | **P2** | **MITIGATED** — `SameSite=Lax`, `HttpOnly`, `Secure` (in prod), and strict `/api` CORS origin rejection (`403 CORS_FORBIDDEN`). For cross-site deployments, add explicit CSRF token / Origin enforcement header. |
| **Code Execution Sandbox** | Python `_orig_import` leak escape; JS dynamic `import()` & `process.getBuiltinModule` escape; `ENABLE_CODE_EXECUTION` defaulted to `true` in production | **P0/P1** | **MITIGATED (DEFAULT OFF IN PROD)** — `ENABLE_CODE_EXECUTION` now defaults to `false` in `production` (and `Dockerfile`/`docker-compose.yml`). Subprocess closure/POSIX `rlimit`/VM guards hardened, **but subprocess `exec()` is NOT a microVM/container isolation boundary** against determined Python `object.__subclasses__()` escapes. |
| **SSRF** | `textExtractor.js` redirect hook only checked `localhost`/`127.0.0.1`; IPv6 brackets in `new URL` bypassed `net.isIP()` | **P1** | **FIXED** — manual redirect loop (`maxRedirects: 0`, up to 2 hops) calling full async `validateExternalUrl()` per hop; IPv6 bracket stripping added. Note: residual DNS-rebinding TOCTOU window exists between `dns.lookup` and `axios.get` TCP connect without a custom pinned `lookup` agent. |
| **XSS / Injection** | Export HTML `data-lang` unescaped attribute quote; `sanitizeNoSql` allowed `__proto__`/`constructor`/`prototype` | **P1** | **FIXED** — `escapeHtmlAttribute()`, `isSafeHttpUrl()`, and `DANGEROUS_KEYS` blocklist added |
| **Prompt Injection** | Untrusted document name could break out of `<untrusted_reference_source>` XML delimiters | **P1** | **FIXED** — XML attribute & closing-tag sanitization in `writingAgent.js`. Note: regex filtering (`sanitizePromptInjection`) is defense-in-depth only and cannot stop novel paraphrases or indirect prompt injections. |
| **CORS / Host Spoofing** | `apiCorsMiddleware` trusted arbitrary `req.get("host")` header | **P2** | **FIXED** — same-origin bypass allowed only for `localhost`, `127.0.0.1`, `*.onrender.com`, `RENDER_EXTERNAL_URL`, and `CORS_ORIGINS` hostnames |
| **Information Leakage** | Malformed JSON, `CastError`, `ValidationError`, `11000` returned HTTP `500`; Gemini key passed in URL query string; logger missed Redis/JWT/GitHub/Render redaction | **P1/P2** | **FIXED** — centralized error mapping (`400`/`409`/`413`), `x-goog-api-key` header, expanded Pino + regex redaction |

---

## 4. Dependency Vulnerability Scan (`npm audit`)

> **Policy:** `npm audit fix --force` was **NOT** run. Only non-breaking `npm audit fix --ignore-scripts` patches were applied and regression-tested.

| Package Set | Before Patch | After Non-Breaking Fix | Patched Key Packages | Remaining (Breaking Upgrades Required) |
|---|---:|---:|---|---|
| **Backend** (`backend/package-lock.json`) | **18** (`3` critical, `7` high, `8` moderate) | **12** (`2` critical, `4` high, `6` moderate) | `axios`, `body-parser`, `path-to-regexp`, `proxy-addr`, `qs`, `express` | `mongodb` (via `mongoose@8`, fix requires breaking `mongoose@9.13.6`), `parse5`/`css-what` (via `cheerio@1.2`, audit suggests downgrade `0.22.0` — rejected), `glob`/`minimatch` (via `swagger-jsdoc@6.3`, audit suggests downgrade `6.2.8` — rejected) |
| **Frontend** (`frontend/package-lock.json`) | **24** (`2` critical, `16` high, `5` moderate, `1` low) | **2** (`0` critical, `1` high, `1` moderate) | `vite` (`7.3.0` -> `7.3.8`), `rollup`, `postcss`, `axios`, `cross-spawn`, `zod`, `js-yaml`, `browserslist`, `nanoid`, `flatted`, `form-data`, `minimatch`, `picomatch`, `source-map-js`, `follow-redirects`, `brace-expansion` | `react-router` / `react-router-dom@6` (fix requires breaking `react-router-dom@7.18.8`; SSR hydration flaw does not apply to this CSR SPA; route navigations use static internal paths) |

### Practical Impact of Remaining CVEs
- **`mongodb` driver CVEs (`mongoose@8`)**: Highest remaining priority. Plan a dedicated `mongoose@9` migration branch with full integration testing (`SRV validation`, `timeout reply isolation`, `OIDC env`).
- **`parse5` / `css-what` (`cheerio@1.2`)**: Only reachable via URL ingestion (`POST /api/documents/url`), mitigated partially by `2 MB` body cap and `10s` timeout. Upgrade when `cheerio` releases non-breaking patched deps.
- **`glob`/`minimatch` (`swagger-jsdoc@6.3`)**: Low runtime risk (`apis: []` — no runtime filesystem globbing is executed!).
- **`react-router-dom@6`**: Low practical risk in CSR-only SPA with static paths. Schedule upgrade to `react-router-dom@7` during next maintenance cycle.
