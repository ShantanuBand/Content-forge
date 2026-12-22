import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import { MongoMemoryServer } from "mongodb-memory-server";
import app from "../app.js";
import { env } from "../config/env.js";
import {
  validateMongoUri,
  classifyMongoError,
  setDatabaseErrorState
} from "../services/dbService.js";

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForEndpoint(url, expectedStatus = 200, timeoutMs = 15000) {
  const start = Date.now();
  let lastErr = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status === expectedStatus) {
        return res;
      }
      lastErr = new Error(`Unexpected status ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw lastErr || new Error(`Timed out waiting for ${url}`);
}

describe("Production Readiness, MongoDB Diagnostics, CORS, Static Assets & Render Simulation", () => {
  let mongoServer = null;
  let mongoUri = "";

  beforeAll(async () => {
    env.GROQ_API_KEY = "";
    env.GEMINI_KEY = "";
    env.OPENAI_API_KEY = "";
    mongoServer = await MongoMemoryServer.create({
      binary: { version: "7.0.14" }
    });
    mongoUri = mongoServer.getUri();
  }, 360000);

  afterAll(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    setDatabaseErrorState(null);
    if (mongoServer) {
      await mongoServer.stop();
      mongoServer = null;
    }
  });

  it("validates MongoDB URIs and classifies DNS, auth, and network failures without leaking secrets", () => {
    expect(validateMongoUri("").valid).toBe(false);
    expect(validateMongoUri("https://example.com").valid).toBe(false);

    const validSrv = validateMongoUri("mongodb+srv://appuser:s3cr3t@cluster0.tgevflc.mongodb.net/contentforge?retryWrites=true");
    expect(validSrv.valid).toBe(true);
    expect(validSrv.isSrv).toBe(true);
    expect(validSrv.hostname).toBe("cluster0.tgevflc.mongodb.net");

    const validLocal = validateMongoUri("mongodb://127.0.0.1:27017/contentforge");
    expect(validLocal.valid).toBe(true);
    expect(validLocal.isSrv).toBe(false);

    const dnsErr = classifyMongoError(
      new Error("querySrv ENOTFOUND _mongodb._tcp.cluster0.tgevflc.mongodb.net mongodb+srv://user:TopSecretPass@cluster0.tgevflc.mongodb.net")
    );
    expect(dnsErr.category).toBe("dns_resolution_error");
    expect(dnsErr.safeMessage).not.toContain("TopSecretPass");
    expect(dnsErr.safeMessage).toContain("MongoDB DNS resolution failed");

    const authErr = classifyMongoError(new Error("MongoServerError: bad auth : Authentication failed."));
    expect(authErr.category).toBe("auth_error");

    const netErr = classifyMongoError(new Error("connect ECONNREFUSED 127.0.0.1:27017"));
    expect(netErr.category).toBe("network_access_error");
  });

  it("reports separate liveness vs readiness and returns HTTP 503 on DB-dependent APIs when MongoDB is disconnected", async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect();
    }
    setDatabaseErrorState(new Error("querySrv ENOTFOUND _mongodb._tcp.cluster0.tgevflc.mongodb.net"));

    const liveRes = await request(app).get("/api/health/live");
    expect(liveRes.status).toBe(200);
    expect(liveRes.body.status).toBe("alive");

    const healthRes = await request(app).get("/api/health");
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.status).toBe("degraded");
    expect(healthRes.body.operational).toBe(false);
    expect(healthRes.body.database.connected).toBe(false);
    expect(healthRes.body.database.errorCategory).toBe("dns_resolution_error");

    const readyRes = await request(app).get("/api/health/ready");
    expect(readyRes.status).toBe(503);
    expect(readyRes.body.status).toBe("not_ready");
    expect(readyRes.body.errorCategory).toBe("dns_resolution_error");

    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({ email: "nobody@example.com", password: "Password123" });
    expect(loginRes.status).toBe(503);
    expect(loginRes.body.code).toBe("DATABASE_UNAVAILABLE");

    const draftsRes = await request(app).get("/api/drafts");
    expect(draftsRes.status).toBe(503);
    expect(draftsRes.body.code).toBe("DATABASE_UNAVAILABLE");

    setDatabaseErrorState(null);
  });

  it("serves built JS/CSS assets with proper MIME types regardless of Origin and scopes CORS strictly to /api", async () => {
    const distAssetsDir = path.resolve(process.cwd(), "..", "frontend", "dist", "assets");
    expect(fs.existsSync(distAssetsDir)).toBe(true);
    const assetFiles = fs.readdirSync(distAssetsDir);
    const jsFile = assetFiles.find((f) => f.endsWith(".js"));
    const cssFile = assetFiles.find((f) => f.endsWith(".css"));
    expect(jsFile).toBeTruthy();
    expect(cssFile).toBeTruthy();

    // Static assets must succeed with 200 even when Origin header is present (Vite modulepreload/crossorigin)
    const jsRenderRes = await request(app)
      .get(`/assets/${jsFile}`)
      .set("Origin", "https://content-forge-ec9l.onrender.com");
    expect(jsRenderRes.status).toBe(200);
    expect(jsRenderRes.headers["content-type"]).toMatch(/javascript/);

    const jsOtherOrigin = await request(app)
      .get(`/assets/${jsFile}`)
      .set("Origin", "https://unrelated.example.com");
    expect(jsOtherOrigin.status).toBe(200);

    const cssRes = await request(app)
      .get(`/assets/${cssFile}`)
      .set("Origin", "https://content-forge-ec9l.onrender.com");
    expect(cssRes.status).toBe(200);
    expect(cssRes.headers["content-type"]).toMatch(/text\/css/);

    // Missing asset must return 404, not SPA index.html
    const missingAsset = await request(app).get("/assets/does-not-exist-12345.js");
    expect(missingAsset.status).toBe(404);

    // SPA fallback serves HTML for client routes, while unknown /api routes return 404 JSON
    const spaRes = await request(app).get("/workspace");
    expect(spaRes.status).toBe(200);
    expect(spaRes.headers["content-type"]).toMatch(/text\/html/);
    expect(spaRes.text).toContain('<div id="root">');

    const missingApi = await request(app).get("/api/nonexistent-endpoint");
    expect(missingApi.status).toBe(404);
    expect(missingApi.body.success).toBe(false);

    // CORS on /api allows Render origin & matching same-origin Host, rejects evil origin with 403 (never 500 or *)
    const allowedOriginRes = await request(app)
      .get("/api/health/live")
      .set("Origin", "https://content-forge-ec9l.onrender.com");
    expect(allowedOriginRes.status).toBe(200);
    expect(allowedOriginRes.headers["access-control-allow-origin"]).toBe("https://content-forge-ec9l.onrender.com");
    expect(allowedOriginRes.headers["access-control-allow-credentials"]).toBe("true");

    const sameOriginRes = await request(app)
      .get("/api/health/live")
      .set("Host", "custom-render-preview.onrender.com")
      .set("Origin", "https://custom-render-preview.onrender.com");
    expect(sameOriginRes.status).toBe(200);
    expect(sameOriginRes.headers["access-control-allow-origin"]).toBe("https://custom-render-preview.onrender.com");

    const blockedOriginRes = await request(app)
      .get("/api/health/live")
      .set("Host", "content-forge-ec9l.onrender.com")
      .set("Origin", "https://evil.example.com");
    expect(blockedOriginRes.status).toBe(403);
    expect(blockedOriginRes.body.code).toBe("CORS_FORBIDDEN");
    expect(blockedOriginRes.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("enforces strict production JWT startup validation when JWT secrets are missing", async () => {
    const port = await getFreePort();
    const spawnEnv = {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      MONGO_URI: mongoUri
    };
    delete spawnEnv.JWT_ACCESS_SECRET;
    delete spawnEnv.JWT_REFRESH_SECRET;
    const result = await new Promise((resolve) => {
      const child = spawn(process.execPath, ["server.js"], {
        cwd: process.cwd(),
        env: spawnEnv,
        stdio: ["ignore", "pipe", "pipe"]
      });
      let stderr = "";
      child.stderr.on("data", (d) => {
        stderr += d.toString();
      });
      child.on("close", (code) => resolve({ code, stderr }));
    });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("FATAL: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set in production.");
  });

  it("boots production server.js with Redis fallback, serves SPA/assets, and passes full auth + RAG + AI + SSE + CRUD flow", async () => {
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, ["server.js"], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: "production",
        PORT: String(port),
        MONGO_URI: mongoUri,
        JWT_ACCESS_SECRET: "prod_test_access_secret_at_least_32_characters_long_01",
        JWT_REFRESH_SECRET: "prod_test_refresh_secret_at_least_32_characters_long_02",
        CORS_ORIGINS: "https://content-forge-ec9l.onrender.com",
        REDIS_URL: "",
        GROQ_API_KEY: "",
        GEMINI_KEY: "",
        OPENAI_API_KEY: ""
      },
      stdio: ["ignore", "pipe", "pipe"]
    });

    let logs = "";
    child.stdout.on("data", (d) => {
      logs += d.toString();
    });
    child.stderr.on("data", (d) => {
      logs += d.toString();
    });

    try {
      const readyRes = await waitForEndpoint(`${baseUrl}/api/health/ready`, 200, 20000);
      const readyJson = await readyRes.json();
      expect(readyJson.status).toBe("ready");
      expect(readyJson.database).toBe("connected");

      const healthRes = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: "https://content-forge-ec9l.onrender.com" }
      });
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers.get("access-control-allow-origin")).toBe("https://content-forge-ec9l.onrender.com");
      const healthJson = await healthRes.json();
      expect(healthJson.status).toBe("ok");
      expect(healthJson.operational).toBe(true);
      expect(healthJson.database.connected).toBe(true);
      expect(healthJson.queue.mode).toBe("in-memory-fallback");
      expect(healthJson.queue.durable).toBe(false);

      const blockedRes = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: "https://attacker.example.net" }
      });
      expect(blockedRes.status).toBe(403);

      // HTML + static assets
      const htmlRes = await fetch(`${baseUrl}/`);
      expect(htmlRes.status).toBe(200);
      const html = await htmlRes.text();
      expect(html).toContain('<div id="root">');

      // Register, Login, Refresh
      const regRes = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Prod Tester",
          email: "prod.tester@example.com",
          password: "StrongPassword123!"
        })
      });
      expect(regRes.status).toBe(201);
      const regData = await regRes.json();
      expect(regData.accessToken).toBeTruthy();

      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "prod.tester@example.com",
          password: "StrongPassword123!"
        })
      });
      expect(loginRes.status).toBe(200);
      const loginData = await loginRes.json();

      const refreshRes = await fetch(`${baseUrl}/api/auth/refresh`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ refreshToken: loginData.refreshToken })
      });
      expect(refreshRes.status).toBe(200);
      const refreshData = await refreshRes.json();
      const accessToken = refreshData.accessToken;

      // Upload markdown doc for RAG
      const form = new FormData();
      form.append(
        "file",
        new Blob(
          [
            "# Kubernetes Pod Scheduling\n\nKube-scheduler binds unscheduled Pods to healthy worker nodes based on resource requests, taints, tolerations, and affinity rules."
          ],
          { type: "text/markdown" }
        ),
        "k8s-scheduling.md"
      );

      const uploadRes = await fetch(`${baseUrl}/api/documents/upload?wait=true`, {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}` },
        body: form
      });
      expect(uploadRes.status).toBe(201);
      const uploadData = await uploadRes.json();
      expect(uploadData.document.status).toBe("ready");
      const docId = uploadData.document._id;

      // RAG retrieval
      const searchRes = await fetch(`${baseUrl}/api/documents/search`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({
          query: "How does kube-scheduler place pods on nodes?",
          documentIds: [docId]
        })
      });
      expect(searchRes.status).toBe(200);
      const searchData = await searchRes.json();
      expect(searchData.chunks.length).toBeGreaterThanOrEqual(1);

      // AI content generation
      const genRes = await fetch(`${baseUrl}/api/ai/generate`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({
          topic: "Kubernetes Pod Scheduling",
          selectedDocumentIds: [docId]
        })
      });
      expect(genRes.status).toBe(200);
      const genData = await genRes.json();
      expect(genData.title).toBeTruthy();
      expect(genData.citations.length).toBeGreaterThanOrEqual(1);

      // Draft CRUD
      const createDraftRes = await fetch(`${baseUrl}/api/drafts`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({
          title: genData.title,
          content: genData.content
        })
      });
      expect(createDraftRes.status).toBe(201);
      const createdDraft = await createDraftRes.json();

      const listDraftsRes = await fetch(`${baseUrl}/api/drafts`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      expect(listDraftsRes.status).toBe(200);
      const listDrafts = await listDraftsRes.json();
      expect(listDrafts.drafts.length).toBe(1);

      const updDraftRes = await fetch(`${baseUrl}/api/drafts/${createdDraft._id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({ title: "Updated K8s Guide" })
      });
      expect(updDraftRes.status).toBe(200);

      const delDraftRes = await fetch(`${baseUrl}/api/drafts/${createdDraft._id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      expect(delDraftRes.status).toBe(200);

      // SSE Streaming pipeline
      const startJobRes = await fetch(`${baseUrl}/api/generations/start`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${accessToken}`
        },
        body: JSON.stringify({
          topic: "Kubernetes Pod Scheduling",
          selectedDocumentIds: [docId]
        })
      });
      expect(startJobRes.status).toBe(202);
      const { jobId } = await startJobRes.json();

      let jobStatus = "";
      for (let i = 0; i < 30; i++) {
        const checkRes = await fetch(`${baseUrl}/api/generations/${jobId}`, {
          headers: { Authorization: `Bearer ${accessToken}` }
        });
        const checkJson = await checkRes.json();
        jobStatus = checkJson.job.status;
        if (["completed", "failed", "cancelled"].includes(jobStatus)) break;
        await new Promise((r) => setTimeout(r, 200));
      }
      expect(jobStatus).toBe("completed");

      const streamRes = await fetch(`${baseUrl}/api/generations/${jobId}/stream`, {
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      expect(streamRes.status).toBe(200);
      expect(streamRes.headers.get("content-type")).toContain("text/event-stream");
      const streamText = await streamRes.text();
      expect(streamText).toContain("event: job_completed");
    } catch (err) {
      err.message = `${err.message}\nServer logs:\n${logs}`;
      throw err;
    } finally {
      child.kill();
    }
  }, 60000);
});
