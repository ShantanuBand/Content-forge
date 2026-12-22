# ContentForge — RAG Evaluation & Quality Report

**Evaluation Date:** 2026-12-22  
**Machine-Readable Artifacts:**
- [`backend/tests/results/rag-eval-metrics.json`](file:///c:/Users/HP/Desktop/content-Pilot/backend/tests/results/rag-eval-metrics.json)
- [`backend/tests/results/rag-benchmark.json`](file:///c:/Users/HP/Desktop/content-Pilot/backend/tests/results/rag-benchmark.json)
- [`backend/tests/results/rag-security-summary.json`](file:///c:/Users/HP/Desktop/content-Pilot/backend/tests/results/rag-security-summary.json)

> **Honesty & Methodology Disclosure:** This evaluation ran offline against an isolated `MongoMemoryServer 7.0.14` database using the deterministic fallback embedding model **`local/semantic-hash-384`** (384-dim FNV-1a token + bigram + char 3-gram feature hashing) and hybrid scoring (`0.52` cosine vector + `0.36` lexical/stem/fuzzy/abbreviation + `0.12` title overlap). Live OpenAI/Gemini dense neural embeddings, Atlas `$vectorSearch`, and LLM-judged Faithfulness/Answer Relevance (RAGAS) were **NOT executed** to avoid uncontrolled paid API calls and because no OpenAI/Gemini keys are configured locally.

---

## 1. Controlled Evaluation Dataset

- **Source:** [`backend/tests/fixtures/ragEvalDataset.js`](file:///c:/Users/HP/Desktop/content-Pilot/backend/tests/fixtures/ragEvalDataset.js)
- **Corpus:** 8 technical Markdown documents (`React Hooks Guide`, `Node.js Event Loop Architecture`, `MongoDB Indexing & Query Performance`, `Express Middleware Pipeline`, `JWT Authentication & Token Rotation`, `REST API Design Principles`, `Docker Containers & Image Optimization`, `PostgreSQL Architecture & MVCC`), plus 2 conflicting-policy documents (`Gateway Cache Policy v1 (2022)` vs `v2 (2026)`), plus 5 prompt-injection fixtures (`INJ-01..INJ-05`).
- **Queries (`52` total):**
  - Direct factual: `18`
  - Paraphrased semantic: `10`
  - Misspelled / abbreviation: `8`
  - Multi-document: `6`
  - Unanswerable / out-of-domain: `10`
  - Separate test coverage for conflicting sources (`RET-11`), prompt injection (`SEC-04..SEC-06`), empty KB (`RET-12`), document deletion exclusion (`RET-13`), selected-doc filtering (`RET-14`), and determinism (`RET-16`).

---

## 2. Measured Retrieval & Security Results

| Metric | Target | Measured Result | Status | Notes |
|---|---:|---:|---|---|
| Dataset Size | `>= 50` | **`52`** (`42` answerable, `10` unanswerable) | **PASS** | Controlled technical corpus |
| Context Recall (`Top-K = 4`) | `>= 85%` | **`97.62%`** (`41 / 42`) | **PASS** | Local hybrid embeddings |
| Context Precision | `>= 85%` | **`95.24%`** | **PASS** | Local hybrid embeddings |
| Mean Reciprocal Rank (MRR) | `—` | **`0.9762`** | **PASS** | Local hybrid embeddings |
| Unanswerable Question Handling | `>= 90%` | **`100.00%`** (`10 / 10`) | **PASS** | All returned `0` irrelevant chunks |
| Cross-User Data Leakage | `0` | **`0`** | **PASS** | Tested via API + `vectorSearchService` + `POST /api/drafts` IDOR tests |
| Fabricated Citations Accepted | `0` | **`0`** | **PASS** | `[99]` flagged in `invalidCitationNumbers` |
| Conflicting Sources Retrieval | Both returned | **PASS** | **PASS** | Both `v1 (2022)` and `v2 (2026)` retrieved |
| Prompt Injection Fixtures Flagged | `5 / 5` | **`5 / 5`** | **PASS** | Plus XML delimiter escaping added in `writingAgent.js` |
| **RAGAS Faithfulness (LLM-judged)** | `>= 90%` | **NOT MEASURED** | **NOT VERIFIED** | Requires live LLM judge + human-reviewed reference answers |
| **RAGAS Answer Relevance (LLM-judged)** | `>= 90%` | **NOT MEASURED** | **NOT VERIFIED** | Requires live LLM judge |
| **Citation Completeness (live prose)** | `—` | **NOT MEASURED** | **NOT VERIFIED** | Current `writingAgent`/`editorAgent` show retrieved sources in dedicated provenance panel rather than inline `[n]` markers |

### Missed & Partial-Precision Cases
- **Missed (`1 / 42`):**
  - `Q23` (*paraphrased*): `"How do you detect stolen refresh token replay?"` — synonym gap (`"stolen"` / `"replay"` vs `"reuse"` / `"revocation"` in source doc) under lexical + hash embeddings. Expected to improve with dense neural embeddings (`OPENAI_API_KEY` or `GEMINI_API_KEY` + `reindexUserDocuments()`).
- **Partial Precision (`2 / 42`):**
  - `Q06` (`precisionAtK = 0.5`): Returned `MongoDB Indexing & Query Performance` (expected) + `PostgreSQL Architecture & MVCC` (adjacent query-performance topic).
  - `Q26` (`precisionAtK = 0.5`): Returned `PostgreSQL Architecture & MVCC` (expected) + `REST API Design Principles`.

---

## 3. Document Ingestion & Pipeline Coverage

- **Supported & Tested:** PDF (multi-page with `[[PAGE:N]]` metadata), DOCX (headings + tables via `mammoth`), TXT, Markdown (tables + fenced code + UTF-8 multilingual), URL ingestion (SSRF validated per redirect hop, HTML table extraction).
- **Rejected Cleanly:** Empty files (`400`), oversized files > `10 MB` (`413 LIMIT_FILE_SIZE`), unsupported extensions (`400`), fake PDF / PE disguised as TXT (`400`), duplicate file/content (`409 DUPLICATE_DOCUMENT`), corrupted PDF (`422 DOCUMENT_PARSE_ERROR`), password-protected PDF (`422 PDF_ENCRYPTED` / `DOCUMENT_PARSE_ERROR`), scanned/textless PDF (`422 NO_EXTRACTABLE_TEXT` — OCR not bundled).

---

## 4. Performance Benchmark (Post-Patch Isolated Run)

Executed via `node backend/tests/ragBenchmark.mjs` against isolated `MongoMemoryServer 7.0.14` + Express HTTP server (`local/semantic-hash-384` + fallback AI):

| Workload | Concurrency | Requests | Errors | Throughput (req/s) | p50 (ms) | p95 (ms) | p99 (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|
| Single Upload + Chunk + Embed (`8` docs) | `1` | `8` | `0` | — | `34.16` | `84.96` | `84.96` |
| Simultaneous Uploads | `5` | `5` | `0` | `34.09` | `141.75` | `142.77` | `142.77` |
| Vector Search (`Top-K = 5`) | `1` | `1` | `0` | `22.21` | `45.00` | `45.00` | `45.00` |
| Vector Search (`Top-K = 5`) | `5` | `5` | `0` | `63.91` | `74.67` | `76.10` | `76.10` |
| Vector Search (`Top-K = 5`) | `10` | `10` | `0` | `98.75` | `96.80` | `97.34` | `97.34` |
| Vector Search (`Top-K = 5`) | `25` | `25` | `0` | `96.80` | `233.19` | `252.90` | `253.00` |
| Vector Search (`Top-K = 5`) | `50` | `50` | `0` | `99.85` | `472.68` | `486.25` | `489.78` |
| Full RAG + Pipeline (Fallback AI) | `1` | `1` | `0` | `4.61` | `217.06` | `217.06` | `217.06` |
| Full RAG + Pipeline (Fallback AI) | `5` | `5` | `0` | `7.95` | `627.58` | `627.85` | `627.85` |

- **Process Memory at End:** RSS `215.22 MB`, Heap Used `109.63 MB`.
- **Important Caveat:** Small controlled corpus (`8` docs) with fallback AI (no LLM network latency). In-process vector search loads a user's `DocumentChunk` embeddings into Node RAM — enable MongoDB Atlas `$vectorSearch` (`USE_ATLAS_VECTOR_SEARCH=true`) before scaling to large corpora.

---

## 5. Key Limitations & Recommendations

1. **Dense Neural Embeddings:** Configure `OPENAI_API_KEY` or `GEMINI_API_KEY` (now transmitted safely via `x-goog-api-key` header) and run `reindexUserDocuments()` for improved synonym recall (`Q23`).
2. **Inline Citation Consistency:** `writingAgent` / `editorAgent` omit inline `[n]` markers in prose and surface sources via the dedicated provenance panel; `editorAgent` now safely masks code blocks so array syntax (`arr[0]`) is never stripped.
3. **Dataset Expansion:** Current 52-question dataset focuses on 8 tech docs; expand with live production-like PDFs, multi-page tables, outdated-vs-current specs, and human-reviewed reference answers before claiming production RAGAS faithfulness scores.
4. **Prompt Injection Defense:** Regex scrubbing + XML attribute/closing-tag escaping reduce attack surface, but cannot guarantee immunity against sophisticated indirect prompt injection inside untrusted documents.
