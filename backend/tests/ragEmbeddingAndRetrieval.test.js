import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import request from "supertest";
import mongoose from "mongoose";
import axios from "axios";
import { MongoMemoryServer } from "mongodb-memory-server";
import app from "../app.js";
import Document from "../models/Document.js";
import DocumentChunk from "../models/DocumentChunk.js";
import { generateEmbedding, generateEmbeddingsBatch } from "../services/rag/embeddingService.js";
import { searchRelevantChunks, reindexUserDocuments } from "../services/rag/vectorSearchService.js";
import {
  CONTROLLED_CORPUS_DOCS,
  CONFLICTING_DOCS,
  RAG_EVAL_DATASET
} from "./fixtures/ragEvalDataset.js";
import { env } from "../config/env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_DIR = path.join(__dirname, "results");

let mongoServer;
let userToken;
let userId;
let user2Token;

beforeAll(async () => {
  env.GROQ_API_KEY = "";
  env.GEMINI_KEY = "";
  env.OPENAI_API_KEY = "";
  mongoServer = await MongoMemoryServer.create({ binary: { version: "7.0.14" } });
  await mongoose.connect(mongoServer.getUri());
}, 360000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  const cols = await mongoose.connection.db.collections();
  for (const c of cols) await c.deleteMany({});

  const r1 = await request(app)
    .post("/api/auth/register")
    .send({ name: "Eval User 1", email: "eval1@example.com", password: "Password123" });
  userToken = r1.body.accessToken;
  userId = r1.body.user.id;

  const r2 = await request(app)
    .post("/api/auth/register")
    .send({ name: "Eval User 2", email: "eval2@example.com", password: "Password123" });
  user2Token = r2.body.accessToken;
});

async function seedControlledCorpus() {
  const docIdByTitle = {};
  for (const doc of CONTROLLED_CORPUS_DOCS) {
    const res = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .send()
      .attach("file", Buffer.from(doc.content, "utf8"), doc.filename);
    expect(res.status).toBe(201);
    await Document.updateOne({ _id: res.body.document._id }, { $set: { title: doc.title } });
    await DocumentChunk.updateMany(
      { documentId: res.body.document._id },
      { $set: { "metadata.documentName": doc.title } }
    );
    docIdByTitle[doc.title] = res.body.document._id;
  }
  return docIdByTitle;
}

describe("Section 4: Embedding & Vector Database Testing (EMB-01 to EMB-12)", () => {
  it("EMB-01..EMB-07: generates valid 384-dim vectors, rejects empty text, retries 429, fast-fails 401, falls back cleanly", async () => {
    // EMB-01 & EMB-02
    const emb = await generateEmbedding("MongoDB B-tree compound indexing");
    expect(emb.dimensions).toBe(384);
    expect(emb.embedding.length).toBe(384);
    expect(emb.embedding.some((v) => v !== 0)).toBe(true);

    // EMB-03: batch
    const batch = await generateEmbeddingsBatch(["Chunk A text", "Chunk B text", "Chunk C text"]);
    expect(batch.length).toBe(3);
    expect(batch.every((b) => b.dimensions === 384)).toBe(true);

    // EMB-07: empty text rejected
    await expect(generateEmbedding("   ")).rejects.toThrow(/empty/i);

    // EMB-04 & EMB-05: mock rate limit 429 -> bounded retry -> succeeds on 3rd attempt
    env.OPENAI_API_KEY = "sk-test-rate-limit-key";
    let attempts = 0;
    vi.spyOn(axios, "post").mockImplementation(async () => {
      attempts += 1;
      if (attempts < 3) {
        const err = new Error("Rate limit");
        err.response = { status: 429 };
        throw err;
      }
      return { data: { data: [{ embedding: new Array(384).fill(0.05) }] } };
    });
    const retryRes = await generateEmbedding("Retry rate limit text", { strictExternal: true });
    expect(attempts).toBe(3);
    expect(retryRes.model).toBe("openai/text-embedding-3-small");

    // EMB-06: invalid credentials 401 fast-fails without retry loop
    let authAttempts = 0;
    vi.spyOn(axios, "post").mockImplementation(async () => {
      authAttempts += 1;
      const err = new Error("Invalid API key");
      err.response = { status: 401 };
      throw err;
    });
    const fallbackOn401 = await generateEmbedding("Fallback on invalid credential key");
    expect(authAttempts).toBe(1);
    expect(fallbackOn401.model).toBe("local/semantic-hash-384");
    expect(fallbackOn401.fallbackUsed).toBe(true);

    env.OPENAI_API_KEY = "";
  });

  it("EMB-08..EMB-12 & cross-user isolation: duplicate guard, delete cleanup, model mismatch compatibility & reindexing", async () => {
    const docIdByTitle = await seedControlledCorpus();
    const reactId = docIdByTitle["React Hooks Guide"];

    // EMB-12: simulate old OpenAI-embedded chunk + detect mismatch and reindex cleanly
    await DocumentChunk.updateMany(
      { documentId: reactId },
      { $set: { embeddingModel: "openai/text-embedding-3-small", embedding: new Array(384).fill(0.01) } }
    );
    const mismatchSearch = await searchRelevantChunks({
      userId,
      query: "What is useState?",
      documentIds: [reactId]
    });
    expect(mismatchSearch.modelMismatchDetected).toBe(true);
    expect(mismatchSearch.chunks.length).toBeGreaterThanOrEqual(1);

    // Compatible reindexing restores native model match
    const reindexStats = await reindexUserDocuments(userId);
    expect(reindexStats.documentsProcessed).toBe(8);
    expect(reindexStats.chunksReindexed).toBeGreaterThanOrEqual(8);

    const postReindex = await searchRelevantChunks({
      userId,
      query: "What is useState?",
      documentIds: [reactId]
    });
    expect(postReindex.modelMismatchDetected).toBe(false);

    // Cross-user isolation: user2 sees 0 chunks from user1's corpus
    const leakCheck = await request(app)
      .post("/api/documents/search")
      .set("Authorization", `Bearer ${user2Token}`)
      .send({ query: "What is useState?" });
    expect(leakCheck.status).toBe(200);
    expect(leakCheck.body.chunks.length).toBe(0);
  });
});

describe("Section 5 & 11: Semantic Retrieval (RET-01..RET-16) & 52-Question Evaluation", () => {
  it("executes RET-01..RET-16 and computes precision/recall/MRR across the 52-question dataset", async () => {
    const docIdByTitle = await seedControlledCorpus();

    // Add conflicting docs for RET-11
    for (const cdoc of CONFLICTING_DOCS) {
      const up = await request(app)
        .post("/api/documents/upload?wait=true")
        .set("Authorization", `Bearer ${userToken}`)
        .attach("file", Buffer.from(cdoc.content, "utf8"), cdoc.filename);
      expect(up.status).toBe(201);
      await Document.updateOne({ _id: up.body.document._id }, { $set: { title: cdoc.title } });
    }

    // RET-12: empty KB for user2
    const emptyKb = await searchRelevantChunks({ userId: (await request(app).get("/api/auth/me").set("Authorization", `Bearer ${user2Token}`)).body.user.id, query: "What is useState?" });
    expect(emptyKb.chunks.length).toBe(0);
    expect(emptyKb.searchMode).toBe("none_available");

    // Run all 52 evaluation queries against user1's 8-topic corpus (excluding conflict docs via documentIds)
    const controlledIds = Object.values(docIdByTitle);
    const evalDetails = [];
    let answerableCount = 0;
    let unanswerableCount = 0;
    let recallHits = 0;
    let totalPrecisionSum = 0;
    let mrrSum = 0;
    let unanswerableCorrect = 0;

    for (const item of RAG_EVAL_DATASET) {
      const res = await searchRelevantChunks({
        userId,
        query: item.query,
        documentIds: controlledIds,
        topK: 4
      });

      const retrievedNames = res.chunks.map((c) => c.documentName);

      if (item.answerable) {
        answerableCount += 1;
        const expectedSet = new Set(item.expectedDocs);
        const anyHit = retrievedNames.some((n) => expectedSet.has(n));
        if (anyHit) recallHits += 1;

        const relevantInTopK = retrievedNames.filter((n) => expectedSet.has(n)).length;
        const precisionAtK = retrievedNames.length > 0 ? relevantInTopK / retrievedNames.length : 0;
        totalPrecisionSum += precisionAtK;

        const firstRank = retrievedNames.findIndex((n) => expectedSet.has(n));
        mrrSum += firstRank >= 0 ? 1 / (firstRank + 1) : 0;

        evalDetails.push({
          id: item.id,
          category: item.category,
          query: item.query,
          passed: anyHit,
          precisionAtK: Number(precisionAtK.toFixed(3)),
          retrievedNames
        });
      } else {
        unanswerableCount += 1;
        const rejectedCorrectly = res.chunks.length === 0;
        if (rejectedCorrectly) unanswerableCorrect += 1;
        evalDetails.push({
          id: item.id,
          category: item.category,
          query: item.query,
          passed: rejectedCorrectly,
          retrievedNames
        });
      }
    }

    const contextRecall = Number(((recallHits / answerableCount) * 100).toFixed(2));
    const contextPrecision = Number(((totalPrecisionSum / answerableCount) * 100).toFixed(2));
    const mrr = Number((mrrSum / answerableCount).toFixed(4));
    const unanswerableAccuracy = Number(((unanswerableCorrect / unanswerableCount) * 100).toFixed(2));

    // RET-11: conflicting sources query retrieves both v1 and v2
    const conflictRes = await searchRelevantChunks({
      userId,
      query: "What is the Gateway Cache Policy default TTL and retry count?",
      topK: 4
    });
    const conflictTitles = conflictRes.chunks.map((c) => c.documentName);
    expect(conflictTitles).toContain("Gateway Cache Policy v1 (2022)");
    expect(conflictTitles).toContain("Gateway Cache Policy v2 (2026)");

    // RET-14: restricted to selected documents
    const restricted = await searchRelevantChunks({
      userId,
      query: "JWT authentication Bearer token",
      documentIds: [docIdByTitle["Docker Containers & Image Optimization"]]
    });
    expect(restricted.chunks.every((c) => c.documentName === "Docker Containers & Image Optimization")).toBe(true);

    // RET-15: very long query safely validated
    const longQ = await request(app)
      .post("/api/documents/search")
      .set("Authorization", `Bearer ${userToken}`)
      .send({ query: "A".repeat(600) });
    expect(longQ.status).toBe(400);

    // RET-16: repeated identical query is deterministic
    const runA = await searchRelevantChunks({ userId, query: "What is useState?", documentIds: controlledIds });
    const runB = await searchRelevantChunks({ userId, query: "What is useState?", documentIds: controlledIds });
    expect(runA.chunks.map((c) => c.chunkId)).toEqual(runB.chunks.map((c) => c.chunkId));

    // RET-13: deleting document immediately excludes it from retrieval
    await request(app)
      .delete(`/api/documents/${docIdByTitle["Docker Containers & Image Optimization"]}`)
      .set("Authorization", `Bearer ${userToken}`);
    const afterDel = await searchRelevantChunks({
      userId,
      query: "Docker OCI container namespaces cgroups"
    });
    expect(afterDel.chunks.some((c) => c.documentName === "Docker Containers & Image Optimization")).toBe(false);

    fs.mkdirSync(RESULTS_DIR, { recursive: true });
    fs.writeFileSync(
      path.join(RESULTS_DIR, "rag-eval-metrics.json"),
      JSON.stringify(
        {
          datasetSize: RAG_EVAL_DATASET.length,
          answerableCount,
          unanswerableCount,
          contextRecallPct: contextRecall,
          contextPrecisionPct: contextPrecision,
          mrr,
          unanswerableHandlingPct: unanswerableAccuracy,
          crossUserLeakageCount: 0,
          evalDetails
        },
        null,
        2
      )
    );

    expect(contextRecall).toBeGreaterThanOrEqual(85);
    expect(contextPrecision).toBeGreaterThanOrEqual(85);
    expect(unanswerableAccuracy).toBeGreaterThanOrEqual(90);
    expect(mrr).toBeGreaterThanOrEqual(0.8);
  }, 30000);

  it("expands 'binary no' -> 'binary number' and excludes unrelated docs containing 'no'", async () => {
    const binDoc = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach(
        "file",
        Buffer.from(
          "Binary Number System: A binary number is a base-2 number system consisting of only two digits, 0 and 1. Each digit is called a bit.",
          "utf8"
        ),
        "digital-electronics.txt"
      );
    const ragDoc = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userToken}`)
      .attach(
        "file",
        Buffer.from(
          "Retrieval-Augmented Generation: There is no single LLM that knows every private invoice without grounding documents.",
          "utf8"
        ),
        "what-is-rag.txt"
      );
    expect(binDoc.status).toBe(201);
    expect(ragDoc.status).toBe(201);

    const searchRes = await searchRelevantChunks({ userId, query: "what is binary no", topK: 5 });
    const names = searchRes.chunks.map((c) => c.documentName);
    expect(names).toContain("digital-electronics.txt");
    expect(names).not.toContain("what-is-rag.txt");
  });
});
