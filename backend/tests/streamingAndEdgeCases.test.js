import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import app from "../app.js";
import GenerationJob from "../models/GenerationJob.js";
import { resetProviderHealthForTests } from "../services/ai/providerRouter.js";

import { env } from "../config/env.js";

let mongoServer;

beforeAll(async () => {
  env.GROQ_API_KEY = "";
  env.GEMINI_KEY = "";
  env.OPENAI_API_KEY = "";
  mongoServer = await MongoMemoryServer.create({
    binary: { version: "7.0.14" }
  });
  await mongoose.connect(mongoServer.getUri());
}, 360000);

afterAll(async () => {
  await mongoose.disconnect();
  if (mongoServer) await mongoServer.stop();
});

beforeEach(async () => {
  resetProviderHealthForTests();
  const collections = await mongoose.connection.db.collections();
  for (const c of collections) {
    await c.deleteMany({});
  }
});

describe("Streaming, Contextual AI, Security Edge Cases & Health", () => {
  it("exposes health check and OpenAPI spec JSON", async () => {
    const health = await request(app).get("/api/health");
    expect(health.status).toBe(200);
    expect(health.body.status).toBe("ok");
    expect(health.body.database.connected).toBe(true);

    const ready = await request(app).get("/api/health/ready");
    expect(ready.status).toBe(200);

    const spec = await request(app).get("/api/docs.json");
    expect(spec.status).toBe(200);
    expect(spec.body.openapi).toBe("3.0.3");
  });

  it("streams real-time SSE generation events and supports cancellation and retry", async () => {
    const reg = await request(app)
      .post("/api/auth/register")
      .send({ name: "Stream User", email: "stream@example.com", password: "Password123" });
    const token = reg.body.accessToken;

    const startRes = await request(app)
      .post("/api/generations/start")
      .set("Authorization", `Bearer ${token}`)
      .send({
        topic: "Event-Driven Microservices",
        articleType: "architecture",
        difficulty: "advanced",
        tone: "technical"
      });

    expect(startRes.status).toBe(202);
    const jobId = startRes.body.jobId;
    expect(jobId).toBeTruthy();

    // Concurrent identical job request deduplicates cleanly
    const dupRes = await request(app)
      .post("/api/generations/start")
      .set("Authorization", `Bearer ${token}`)
      .send({
        topic: "Event-Driven Microservices",
        articleType: "architecture",
        difficulty: "advanced",
        tone: "technical"
      });
    expect(dupRes.status).toBe(202);
    expect(dupRes.body.deduplicated).toBe(true);
    expect(dupRes.body.jobId).toBe(jobId);

    // Wait briefly for in-memory pipeline to finish (uses fast template fallback in test mode if no keys)
    let jobState;
    for (let i = 0; i < 25; i++) {
      const check = await request(app)
        .get(`/api/generations/${jobId}`)
        .set("Authorization", `Bearer ${token}`);
      jobState = check.body.job;
      if (["completed", "failed", "cancelled"].includes(jobState.status)) break;
      await new Promise((r) => setTimeout(r, 200));
    }

    expect(jobState.status).toBe("completed");
    expect(jobState.stages.length).toBe(8);
    expect(jobState.events.length).toBeGreaterThanOrEqual(8);

    // Stream endpoint replays persisted events cleanly
    const streamRes = await request(app)
      .get(`/api/generations/${jobId}/stream`)
      .set("Authorization", `Bearer ${token}`);
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers["content-type"]).toContain("text/event-stream");
    expect(streamRes.text).toContain("event: job_completed");

    // Cancel a queued job directly
    const job2 = await GenerationJob.create({
      userId: reg.body.user.id,
      topic: "Cancel Test",
      status: "running",
      currentStage: "generating_content",
      stages: [{ name: "generating_content", label: "Generating technical content", status: "running" }]
    });

    const cancelRes = await request(app)
      .post(`/api/generations/${job2._id}/cancel`)
      .set("Authorization", `Bearer ${token}`);
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.job.status).toBe("cancelled");

    // Retry from failed stage
    const retryRes = await request(app)
      .post(`/api/generations/${job2._id}/retry/understanding_topic`)
      .set("Authorization", `Bearer ${token}`);
    expect(retryRes.status).toBe(202);
  }, 30000);

  it("handles empty documents, cross-user document isolation, XSS in HTML export, and contextual AI", async () => {
    const user1 = await request(app)
      .post("/api/auth/register")
      .send({ name: "User One", email: "one@example.com", password: "Password123" });
    const user2 = await request(app)
      .post("/api/auth/register")
      .send({ name: "User Two", email: "two@example.com", password: "Password123" });

    // Empty file upload rejected
    const emptyRes = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${user1.body.accessToken}`)
      .attach("file", Buffer.from(""), "empty.txt");
    expect(emptyRes.status).toBe(400);

    // Valid TXT upload by User 1
    const okDoc = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${user1.body.accessToken}`)
      .attach("file", Buffer.from("Kubernetes uses etcd as its consistent backing store for cluster state.", "utf8"), "k8s.txt");
    expect(okDoc.status).toBe(201);
    const docId = okDoc.body.document._id;

    // User 2 cannot read or delete User 1's document
    const readOther = await request(app)
      .get(`/api/documents/${docId}`)
      .set("Authorization", `Bearer ${user2.body.accessToken}`);
    expect(readOther.status).toBe(403);

    const delOther = await request(app)
      .delete(`/api/documents/${docId}`)
      .set("Authorization", `Bearer ${user2.body.accessToken}`);
    expect(delOther.status).toBe(403);

    // Contextual AI endpoint works
    const ctxRes = await request(app)
      .post("/api/ai/contextual")
      .set("Authorization", `Bearer ${user1.body.accessToken}`)
      .send({ action: "simplify", selectedText: "Idempotency guarantees identical state across retries." });
    expect(ctxRes.status).toBe(200);
    expect(ctxRes.body.suggestedText).toBeTruthy();

    // XSS payload in title/body is safely escaped on HTML export
    const xssDraft = await request(app)
      .post("/api/drafts")
      .set("Authorization", `Bearer ${user1.body.accessToken}`)
      .send({
        title: "<script>alert(1)</script>Safe Title",
        content: "Body with <script>evil()</script> payload."
      });
    expect(xssDraft.status).toBe(201);

    const htmlExport = await request(app)
      .get(`/api/export/${xssDraft.body._id}?format=html`)
      .set("Authorization", `Bearer ${user1.body.accessToken}`);
    expect(htmlExport.status).toBe(200);
    expect(htmlExport.text).not.toContain("<script>alert(1)</script>");
    expect(htmlExport.text).not.toContain("<script>evil()</script>");
  }, 20000);
});
