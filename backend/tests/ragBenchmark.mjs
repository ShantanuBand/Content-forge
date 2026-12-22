import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import http from "http";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import app from "../app.js";
import { env } from "../config/env.js";
import { CONTROLLED_CORPUS_DOCS } from "./fixtures/ragEvalDataset.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_DIR = path.join(__dirname, "results");

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return Number(sorted[idx].toFixed(2));
}

async function measureBatch(concurrency, fn) {
  const latencies = [];
  let errors = 0;
  const startAll = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async (_, i) => {
      const t0 = performance.now();
      try {
        await fn(i);
      } catch {
        errors += 1;
      } finally {
        latencies.push(performance.now() - t0);
      }
    })
  );
  const totalMs = performance.now() - startAll;
  latencies.sort((a, b) => a - b);
  return {
    concurrency,
    requests: concurrency,
    errors,
    errorRatePct: Number(((errors / concurrency) * 100).toFixed(2)),
    totalMs: Number(totalMs.toFixed(2)),
    throughputRps: Number(((concurrency / totalMs) * 1000).toFixed(2)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99)
  };
}

async function main() {
  env.NODE_ENV = "test";
  env.GROQ_API_KEY = "";
  env.GEMINI_KEY = "";
  env.OPENAI_API_KEY = "";

  const mongoServer = await MongoMemoryServer.create({ binary: { version: "7.0.14" } });
  await mongoose.connect(mongoServer.getUri());

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  try {
    // Register isolated benchmark user
    const regRes = await fetch(`${baseUrl}/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Bench User",
        email: "bench@example.com",
        password: "Password123"
      })
    });
    const regData = await regRes.json();
    const token = regData.accessToken;

    // 1. Seed 8 corpus docs via HTTP multipart upload and measure upload/index latency
    const uploadLatencies = [];
    for (const doc of CONTROLLED_CORPUS_DOCS) {
      const form = new FormData();
      form.append("file", new Blob([doc.content], { type: "text/markdown" }), doc.filename);
      const t0 = performance.now();
      const res = await fetch(`${baseUrl}/documents/upload?wait=true`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form
      });
      uploadLatencies.push(performance.now() - t0);
      if (!res.ok) throw new Error(`Seed upload failed: ${res.status}`);
    }
    uploadLatencies.sort((a, b) => a - b);

    // 2. Simultaneous uploads (concurrency 5)
    const simUploads = await measureBatch(5, async (i) => {
      const form = new FormData();
      form.append(
        "file",
        new Blob([`Concurrent benchmark document #${i}: distributed locking and consensus latency test.`], {
          type: "text/plain"
        }),
        `concurrent-doc-${i}.txt`
      );
      const res = await fetch(`${baseUrl}/documents/upload?wait=true`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: form
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    });

    // 3. Vector search latency under concurrency 1, 5, 10, 25, 50
    const queries = [
      "What is useState in React?",
      "How does Node.js event loop handle async I/O?",
      "MongoDB ESR compound indexing query optimization",
      "JWT Bearer token rotation security",
      "PostgreSQL MVCC concurrent transactions"
    ];
    const searchBenchmarks = [];
    for (const c of [1, 5, 10, 25, 50]) {
      const metrics = await measureBatch(c, async (i) => {
        const res = await fetch(`${baseUrl}/documents/search`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ query: queries[i % queries.length], topK: 5 })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      });
      searchBenchmarks.push(metrics);
    }

    // 4. End-to-end RAG + Multi-Agent generation latency (concurrency 1 & 5, template fallback mode)
    const genBenchmarks = [];
    for (const c of [1, 5]) {
      const metrics = await measureBatch(c, async (i) => {
        const res = await fetch(`${baseUrl}/ai/generate`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`
          },
          body: JSON.stringify({ topic: queries[i % queries.length] })
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      });
      genBenchmarks.push(metrics);
    }

    const mem = process.memoryUsage();
    const report = {
      timestamp: new Date().toISOString(),
      environment: "Isolated MongoMemoryServer 7.0.14 + Express HTTP server (local semantic-hash-384 + fallback AI)",
      singleUploadIndexing: {
        samples: uploadLatencies.length,
        p50Ms: percentile(uploadLatencies, 50),
        p95Ms: percentile(uploadLatencies, 95),
        p99Ms: percentile(uploadLatencies, 99)
      },
      simultaneousUploads: simUploads,
      vectorSearchConcurrency: searchBenchmarks,
      ragGenerationFallbackConcurrency: genBenchmarks,
      processMemoryMb: {
        rssMb: Number((mem.rss / 1024 / 1024).toFixed(2)),
        heapUsedMb: Number((mem.heapUsed / 1024 / 1024).toFixed(2))
      }
    };

    fs.mkdirSync(RESULTS_DIR, { recursive: true });
    fs.writeFileSync(path.join(RESULTS_DIR, "rag-benchmark.json"), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
  } finally {
    server.close();
    await mongoose.disconnect();
    await mongoServer.stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
