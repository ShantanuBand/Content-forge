# ContentForge — Intelligent AI Technical Content Platform

ContentForge is a full-stack, production-oriented AI technical writing and engineering knowledge platform featuring Retrieval-Augmented Generation (RAG), a 6-agent orchestrated content pipeline, sandboxed code verification, intelligent multi-provider AI routing, real-time Server-Sent Events (SSE) streaming, Git-inspired version control, and multi-format publishing.

---

## Core Capabilities

- **RAG Knowledge Base**: Upload PDF, TXT, Markdown, and DOCX files or ingest technical documentation URLs (with SSRF protection & prompt injection mitigation). Documents are cleaned, chunked with overlap and page metadata, embedded into consistent 384-dim vectors, and searched via MongoDB Atlas `$vectorSearch` (when enabled) or hybrid cosine + lexical similarity.
- **6-Agent Orchestrated AI Pipeline**:
  1. **Research Agent** — Topic analysis, concept extraction, gap detection, and RAG retrieval.
  2. **Planning Agent** — Structured outline, section depth, and code-block planning.
  3. **Writing Agent** — Audience/tone-aware Markdown authoring with strict `[n]` source citations and real-time token streaming.
  4. **Verification Agent** — Claim-level auditing against retrieved sources (distinguishing supported vs. unsupported claims without fabricating citations).
  5. **Code Validation Agent** — Extracts fenced code blocks, executes safe snippets in an isolated sandbox, and suggests AI corrections on failures.
  6. **Editor Agent** — Polishes grammar and clarity while preserving verified citations and code blocks.
- **Sandboxed Code Verification Engine**:
  - **JavaScript**: AST syntax validation + isolated child subprocess (`node --experimental-permission`, scrubbed `env`, `--max-old-space-size`, restricted `Module._load`, execution timeout, 16KB output cap).
  - **Python**: `ast.parse` syntax validation + isolated `python -I -S` subprocess blocking OS/filesystem/network modules.
  - **TypeScript & JSON**: Compiler API syntax diagnostics (`typescript`) and `JSON.parse` validation.
  - All other languages are clearly flagged `unsupported_language` / `manual_verification_required`.
- **Intelligent AI Provider Router**: Unified adapter across Groq, Google Gemini, and OpenAI with capability/latency/cost scoring, circuit breakers, exponential backoff with jitter, budget caps, `AbortController` propagation, and recorded MongoDB telemetry.
- **Real-Time SSE Streaming**: Streams all 8 pipeline stages and progressive tokens with Stop Generation, independent Failed-Stage Retry, partial recovery, and `Last-Event-ID` reconnect support.
- **Studio Editor & Version Control**: Split-screen Markdown editor + live preview, contextual AI actions with Accept/Reject diff preview, undo/redo, auto-save, word count/reading time, dark/light theme, named checkpoints, line-diff comparison, and non-destructive version restore.
- **Authentication, Security & Export**: bcrypt password hashing, JWT access + rotating HttpOnly refresh tokens with reuse detection, session management, strict user resource ownership, Helmet, restricted CORS, rate limiting, Zod validation, NoSQL injection & XSS protection, and export to PDF, DOCX, Markdown, HTML, and TXT.

---

## System Architecture

```mermaid
flowchart LR
  UI["React 18 + Vite Studio UI"] -->|"REST + SSE + JWT"| API["Express API Gateway (Helmet, CORS, Rate Limit, Zod)"]
  API --> Auth["Auth & Session Service (bcrypt + JWT + Refresh Rotation)"]
  API --> KB["RAG Service (PDF/DOCX/MD/TXT/URL -> Chunker -> 384d Embeddings)"]
  API --> Orch["Multi-Agent Orchestrator (SSE Event Bus + AbortController)"]
  Orch --> Router["Intelligent AI Router (Circuit Breaker + Backoff + Cost/Latency Scoring)"]
  Router --> Providers["Groq / Gemini / OpenAI / Explicit Template Fallback"]
  Orch --> Sandbox["Isolated Code Sandbox (Node Permission Subprocess / Python -I -S / TS Compiler)"]
  API --> Queue["BullMQ + Redis (or Explicit In-Memory Fallback)"]
  API --> DB[("MongoDB / Atlas Vector Search")]
```

---

## Multi-Agent AI Generation Workflow

```mermaid
flowchart TD
  Start["Topic + Audience + Tone + Selected Docs"] --> S1["1. Understanding Topic (Research Agent)"]
  S1 --> S2["2. Retrieving Reference Materials (RAG Vector Search)"]
  S2 --> S3["3. Preparing Article Outline (Planning Agent)"]
  S3 --> S4["4. Generating Technical Content (Writing Agent + SSE Tokens)"]
  S4 --> S5["5. Verifying Factual Claims (Verification Agent)"]
  S5 --> S6["6. Validating Code Examples (Code Sandbox Agent)"]
  S6 --> S7["7. Editing & Formatting (Editor Agent)"]
  S7 --> S8["8. Finalizing Article (Citations + Code Results + Telemetry)"]
```

---

## RAG Pipeline

```mermaid
flowchart LR
  Input["File Upload (PDF/DOCX/MD/TXT) or URL"] --> Sec["Security Gates (Magic Bytes + Size Limit + SSRF + Prompt-Injection Filter)"]
  Sec --> Extract["Text & Page Marker Extraction"]
  Extract --> Chunk["Overlapping Boundary-Aware Chunker"]
  Chunk --> Embed["384-Dim Normalized Embedding + Cache"]
  Embed --> Store[("MongoDB DocumentChunk")]
  Query["User Topic Query"] --> QEmbed["Query Embedding"]
  QEmbed --> Search["Atlas $vectorSearch OR Hybrid Cosine + Lexical Scorer"]
  Store --> Search
  Search --> Cites["Ranked Excerpts with [n] Citations"]
```

---

## Project Folder Structure

```text
content-Pilot/
├── .github/workflows/ci.yml      # GitHub Actions CI/CD pipeline
├── Dockerfile                    # Multi-stage production container (non-root)
├── docker-compose.yml            # App + MongoDB 7 + Redis 7 stack
├── package.json                  # Root orchestration scripts
├── backend/
│   ├── app.js                    # Express app, security middleware, routes, Swagger
│   ├── server.js                 # Startup, DB migration, queue init, graceful shutdown
│   ├── .env.example              # Safe environment variable template
│   ├── config/                   # env.js, logger.js (Pino redaction), swagger.js
│   ├── controllers/              # auth, draft, document, generation, ai, code, analytics, export
│   ├── middleware/               # auth, validate, rateLimiters, errorHandler
│   ├── models/                   # User, RefreshToken, Draft, ArticleVersion, Document, DocumentChunk,
│   │                             # GenerationJob, AgentExecution, Citation, CodeValidationResult, ProviderUsage
│   ├── queues/                   # queueService.js (BullMQ + Redis / in-memory fallback)
│   ├── routes/                   # REST + SSE + public routes
│   ├── services/
│   │   ├── ai/                   # modelRegistry.js, providerRouter.js
│   │   ├── agents/               # agentSchemas, research, planning, writing, verification, codeValidation, editor, orchestrator
│   │   ├── code/                 # codeValidator.js (isolated JS/Python/TS/JSON sandbox)
│   │   ├── rag/                  # textExtractor, chunker, embeddingService, vectorSearchService, documentProcessor
│   │   ├── authService.js
│   │   ├── versionService.js
│   │   └── migrationService.js
│   ├── utils/                    # security.js (SSRF, NoSQL sanitize, XSS, prompt-injection filter)
│   ├── validators/               # Zod request schemas
│   └── tests/                    # Vitest + Supertest + mongodb-memory-server test suites
└── frontend/
    └── src/
        ├── App.jsx               # Code-split routes + Auth & Theme providers
        ├── context/              # AuthContext, ThemeContext
        ├── services/api.js       # Axios client with automatic refresh-token rotation
        ├── components/           # Navbar, PipelineTracker (Sankey flow), VerificationPanel,
        │                         # MarkdownRenderer, CodeBlock, DiffViewer, DraftList, Icons
        └── pages/                # WorkspaceDashboard, KnowledgeBase, AnalyticsPage,
                                  # EditDraft, DraftDetail, SecurityPage, AuthPage, PublicArticle
```

---

## Database Architecture

11 Mongoose collections with ownership indexes (`userId`) and timestamps:
- **User**: Account credentials (`passwordHash`), role, UI preferences.
- **RefreshToken**: Hashed refresh tokens (`tokenHash`), `familyId` for reuse detection, TTL expiry.
- **Draft**: Backward-compatible `{ title, content }` plus `userId`, `isLegacy`, `visibility`, `shareSlug`, `currentVersion`, `verificationSummary`, `providersUsed`, `wordCount`, `readingTimeMinutes`.
- **ArticleVersion**: Immutable revision snapshots with `versionNumber`, `authorType` (`user` | `ai` | `system`), `checkpointName`, `diffStats`, `restoredFromVersion`.
- **Document & DocumentChunk**: Uploaded file/URL metadata and 384-dim embeddings with `pageNumber` and offsets.
- **GenerationJob & AgentExecution**: Pipeline stage state, intermediate outputs, SSE event log, token usage, cost, and latency.
- **Citation & CodeValidationResult**: Grounded source excerpts and sandbox execution results linked to jobs and articles.
- **ProviderUsage**: Per-call AI telemetry powering the live Analytics dashboard.

### Legacy Data Migration Strategy
Pre-upgrade drafts without a `userId` are never deleted or overwritten. On startup, `runSafeStartupMigration()` tags unowned drafts with `isLegacy: true` and backfills word counts. Authenticated users can claim legacy single-tenant drafts into their account via `POST /api/drafts/claim-legacy` (also available in **Sessions & Security**).

---

## API Overview

Full interactive OpenAPI 3.0 documentation is served at `/api/docs` (JSON at `/api/docs.json`).

- `GET /api/health` & `GET /api/health/ready` — Liveness, DB, queue mode, and provider health.
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/refresh`, `POST /api/auth/logout`, `GET /api/auth/sessions`, `DELETE /api/auth/sessions/:sessionId`
- `GET/POST/PUT/DELETE /api/drafts` (+ `/api/articles` alias), `PATCH /api/drafts/:id/visibility`, `GET /api/drafts/:id/versions`, `GET /api/drafts/:id/versions/compare`, `POST /api/drafts/:id/versions/:versionNumber/restore`
- `POST /api/documents/upload`, `POST /api/documents/url`, `GET /api/documents`, `POST /api/documents/search`, `DELETE /api/documents/:id`
- `POST /api/generations/start`, `GET /api/generations/:jobId/stream` (SSE), `POST /api/generations/:jobId/cancel`, `POST /api/generations/:jobId/retry/:stageName`
- `POST /api/ai/generate` (backward-compatible), `POST /api/ai/contextual`
- `POST /api/code/validate`, `POST /api/code/suggest-fix`
- `GET /api/analytics`
- `GET /api/export/:id?format=pdf|docx|md|html|txt`
- `GET /api/public/articles/:slug`

---

## Local Setup & Running

1. **Backend**:
   ```bash
   cd backend
   cp .env.example .env
   # Edit .env with your MONGO_URI, JWT secrets, and AI API keys
   npm install
   npm start
   ```
2. **Frontend**:
   ```bash
   cd frontend
   npm install
   npm run dev
   ```
3. **Docker Compose (Full Stack + MongoDB + Redis)**:
   ```bash
   docker compose up --build
   ```

---

## Audit & Operations Documentation

- [`SECURITY_AUDIT_REPORT.md`](SECURITY_AUDIT_REPORT.md) — Secret exposure findings, OWASP hardening matrix, and `npm audit` summary.
- [`SECRET_ROTATION_CHECKLIST.md`](SECRET_ROTATION_CHECKLIST.md) — Compromised credential rotation steps & `git-filter-repo` cleanup plan.
- [`APPLICATION_AUDIT_REPORT.md`](APPLICATION_AUDIT_REPORT.md) — Architecture map, module statuses, and full REST API inventory.
- [`BUG_FIX_REPORT.md`](BUG_FIX_REPORT.md) — Defect register (`BUG-101`–`BUG-116`), root causes, fixes, and regression results.
- [`E2E_TEST_REPORT.md`](E2E_TEST_REPORT.md) — Automated Vitest (`46/46`) and live-browser E2E test evidence.
- [`RAG_EVALUATION_REPORT.md`](RAG_EVALUATION_REPORT.md) — 52-question RAG evaluation metrics (`local/semantic-hash-384`), benchmark latency, and limitations.
- [`DEPLOYMENT_GUIDE.md`](DEPLOYMENT_GUIDE.md) — Complete environment variable inventory, Docker, Atlas, and Render setup.
- [`PRODUCTION_READINESS_CHECKLIST.md`](PRODUCTION_READINESS_CHECKLIST.md) — Verified items and remaining deployment blockers.

---

## Hosting Limitations, Security Controls & Known Notes

- **Secret Prevention**: Activate the portable pre-commit secret scanner locally with `git config core.hooksPath .githooks` (pair with GitHub Secret Scanning & Push Protection; local hooks can be bypassed). Never commit `.env` files.
- **GitHub Actions**: `.github/workflows/ci.yml` is strictly manual-only (`on: workflow_dispatch`).
- **Authentication & Token Storage**: Access tokens live in memory only; refresh tokens use rotating `HttpOnly`, `SameSite=Lax`, `Secure` (prod) cookies with reuse detection — no JWTs are stored in `localStorage`.
- **Legacy Draft Claiming**: `POST /api/drafts/claim-legacy` is restricted to `admin` accounts only (`403 FORBIDDEN` for standard users).
- **Background Workers & Redis**: Without `REDIS_URL`, ContentForge runs an explicit `in-memory-fallback` worker (`GET /api/health` reports `queue.mode: "in-memory-fallback"`, `durable: false`). Jobs are not durable across restarts.
- **Vector Search & Embeddings**: Without `OPENAI_API_KEY` or `GEMINI_API_KEY`, retrieval uses deterministic `local/semantic-hash-384` embeddings + hybrid scoring (`0.52` vector / `0.36` lexical / `0.12` title). Atlas `$vectorSearch` requires `USE_ATLAS_VECTOR_SEARCH=true` with a configured 384-dim index.
- **Code Execution Sandbox**: `ENABLE_CODE_EXECUTION` **defaults to `false` in `NODE_ENV=production`** (including `Dockerfile` and `docker-compose.yml`), providing safe syntax-only validation on shared PaaS hosting like Render. Subprocess execution in dev/test is NOT a microVM/container isolation boundary.
- **SSE Streaming**: Reverse proxies (Nginx/Cloudflare) must disable response buffering (`X-Accel-Buffering: no`, already set by the API).
- **Health Probes**: `/api/health/live` (process liveness `200`), `/api/health` (combined `ok`/`degraded` status), `/api/health/ready` (`200` when MongoDB is connected, `503` otherwise).
- **Known Missing Auth Features**: Password reset, email verification, and MFA are not implemented.
- **Unresolved Breaking Dependency Upgrades**: See `SECURITY_AUDIT_REPORT.md` for `mongoose@9` (`mongodb` driver CVEs), `react-router-dom@7`, `cheerio`, and `swagger-jsdoc` notes.
