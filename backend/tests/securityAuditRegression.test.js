import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import request from "supertest";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import axios from "axios";
import { connectTestDb, disconnectTestDb } from "./helpers/testDb.js";
import app from "../app.js";
import { env, validateEnvConfig } from "../config/env.js";
import { redactSensitiveText } from "../config/logger.js";
import { sanitizeNoSql, validateExternalUrl } from "../utils/security.js";
import { validateCodeSnippet } from "../services/code/codeValidator.js";
import { extractTextFromUrl } from "../services/rag/textExtractor.js";
import { runEditorAgent } from "../services/agents/editorAgent.js";
import Citation from "../models/Citation.js";
import GenerationJob from "../models/GenerationJob.js";

beforeAll(async () => {
  env.GROQ_API_KEY = "";
  env.GEMINI_KEY = "";
  env.OPENAI_API_KEY = "";
  await connectTestDb();
}, 360000);

afterAll(async () => {
  await disconnectTestDb();
});

beforeEach(async () => {
  vi.restoreAllMocks();
  const cols = await mongoose.connection.db.collections();
  for (const c of cols) await c.deleteMany({});
});

describe("Security Audit Hardening & Regression Suite", () => {
  it("handles malformed JSON, invalid ObjectIds, and spoofed Host CORS cleanly", async () => {
    const badJson = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send('{"email": "broken');
    expect(badJson.status).toBe(400);
    expect(badJson.body.code).toBe("INVALID_JSON");

    const spoofedCors = await request(app)
      .get("/api/health/live")
      .set("Host", "evil.example.net")
      .set("Origin", "https://evil.example.net");
    expect(spoofedCors.status).toBe(403);
    expect(spoofedCors.body.code).toBe("CORS_FORBIDDEN");

    const reg = await request(app)
      .post("/api/auth/register")
      .send({ name: "Id Tester", email: "idtest@example.com", password: "Password123" });
    const token = reg.body.accessToken;

    const badSession = await request(app)
      .delete("/api/auth/sessions/not-an-object-id")
      .set("Authorization", `Bearer ${token}`);
    expect(badSession.status).toBe(400);
    expect(badSession.body.code).toBe("INVALID_ID");

    const badValId = await request(app)
      .post("/api/code/validate")
      .set("Authorization", `Bearer ${token}`)
      .send({ code: "console.log(1)", language: "javascript", validationId: "bad-id" });
    expect(badValId.status).toBe(400);
    expect(badValId.body.code).toBe("INVALID_ID");
  });

  it("handles concurrent duplicate registration and concurrent refresh rotation atomically", async () => {
    const [r1, r2] = await Promise.all([
      request(app).post("/api/auth/register").send({
        name: "Race User",
        email: "race@example.com",
        password: "Password123"
      }),
      request(app).post("/api/auth/register").send({
        name: "Race User",
        email: "race@example.com",
        password: "Password123"
      })
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const winner = r1.status === 201 ? r1 : r2;
    const refreshTok = winner.body.refreshToken;

    const [ref1, ref2] = await Promise.all([
      request(app).post("/api/auth/refresh").send({ refreshToken: refreshTok }),
      request(app).post("/api/auth/refresh").send({ refreshToken: refreshTok })
    ]);
    const refStatuses = [ref1.status, ref2.status].sort();
    expect(refStatuses).toEqual([200, 401]);

    // Reject forged alg=none JWT token
    const fakeHeader = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
    const fakePayload = Buffer.from(
      JSON.stringify({ sub: winner.body.user.id, email: "race@example.com", type: "access" })
    ).toString("base64url");
    const noneToken = `${fakeHeader}.${fakePayload}.`;
    const noneRes = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${noneToken}`);
    expect(noneRes.status).toBe(401);
  });

  it("prevents cross-user generationJobId/citation linking and hides private excerpts on public shares", async () => {
    const userA = await request(app)
      .post("/api/auth/register")
      .send({ name: "Alice", email: "alice.iso@example.com", password: "Password123" });
    const userB = await request(app)
      .post("/api/auth/register")
      .send({ name: "Bob", email: "bob.iso@example.com", password: "Password123" });

    const docA = await request(app)
      .post("/api/documents/upload?wait=true")
      .set("Authorization", `Bearer ${userA.body.accessToken}`)
      .attach("file", Buffer.from("SECRET_ALICE_DOCUMENT_EXCERPT for internal architecture only.", "utf8"), "alice-secret.txt");
    expect(docA.status).toBe(201);

    const jobA = await GenerationJob.create({
      userId: userA.body.user.id,
      topic: "Alice Private Topic",
      status: "completed"
    });
    const docDetailA = await request(app)
      .get(`/api/documents/${docA.body.document._id}`)
      .set("Authorization", `Bearer ${userA.body.accessToken}`);
    const chunkAId = docDetailA.body.chunks[0]._id;

    await Citation.create({
      jobId: jobA._id,
      userId: userA.body.user.id,
      citationNumber: 1,
      documentId: docA.body.document._id,
      documentName: "alice-secret.txt",
      chunkId: chunkAId,
      excerpt: "SECRET_ALICE_DOCUMENT_EXCERPT for internal architecture only."
    });

    // User B tries to link User A's generationJobId -> must be 403
    const hijackJob = await request(app)
      .post("/api/drafts")
      .set("Authorization", `Bearer ${userB.body.accessToken}`)
      .send({
        title: "Hijack",
        content: "Attempt",
        generationJobId: jobA._id.toString()
      });
    expect(hijackJob.status).toBe(403);

    // User B tries to attach User A's document/chunk citation -> must be 403
    const hijackCit = await request(app)
      .post("/api/drafts")
      .set("Authorization", `Bearer ${userB.body.accessToken}`)
      .send({
        title: "Hijack Cit",
        content: "Attempt",
        citations: [{ citationNumber: 1, documentId: docA.body.document._id, chunkId: chunkAId }]
      });
    expect(hijackCit.status).toBe(403);

    // User A creates a public article linked to jobA -> public endpoint & User B must NOT see private excerpt
    const draftA = await request(app)
      .post("/api/drafts")
      .set("Authorization", `Bearer ${userA.body.accessToken}`)
      .send({
        title: "Public Summary",
        content: "Safe high-level overview.",
        visibility: "public",
        generationJobId: jobA._id.toString()
      });
    expect(draftA.status).toBe(201);

    const pubRes = await request(app).get(`/api/public/articles/${draftA.body.shareSlug}`);
    expect(pubRes.status).toBe(200);
    expect(JSON.stringify(pubRes.body)).not.toContain("SECRET_ALICE_DOCUMENT_EXCERPT");

    const crossRead = await request(app)
      .get(`/api/drafts/${draftA.body._id}`)
      .set("Authorization", `Bearer ${userB.body.accessToken}`);
    expect(crossRead.status).toBe(200);
    expect(JSON.stringify(crossRead.body)).not.toContain("SECRET_ALICE_DOCUMENT_EXCERPT");
  });

  it("blocks prototype pollution, IPv6 SSRF, redirect SSRF, HTML attribute XSS, and secret log leaks", async () => {
    const polluted = sanitizeNoSql(JSON.parse('{"__proto__":{"polluted":true},"constructor":{},"safe":1}'));
    expect(({}).polluted).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(polluted, "__proto__")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(polluted, "constructor")).toBe(false);
    expect(polluted.safe).toBe(1);

    await expect(validateExternalUrl("http://[::1]:5000/admin")).rejects.toThrow();

    vi.spyOn(axios, "get").mockResolvedValueOnce({
      status: 302,
      headers: { location: "http://169.254.169.254/latest/meta-data/" },
      data: ""
    });
    await expect(extractTextFromUrl("https://93.184.216.34/doc")).rejects.toThrow(/private|reserved/i);

    const fakeRedis = ["redis", "://user:", "superpass", "@host:6379"].join("");
    const fakeGh = ["ghp", "_123456789012345678901234567890"].join("");
    const fakeRender = ["rnd", "_123456789012345678901234"].join("");
    const fakeKeyParam = ["?key=", "AIza", "SecretValue123"].join("");
    const redacted = redactSensitiveText(`${fakeRedis} ${fakeGh} ${fakeRender} ${fakeKeyParam}`);
    expect(redacted).not.toContain("superpass");
    expect(redacted).not.toContain(fakeGh);
    expect(redacted).not.toContain(fakeRender);
    expect(redacted).not.toContain("SecretValue123");

    // HTML export escapes double quotes inside fenced code block language attribute
    const reg = await request(app)
      .post("/api/auth/register")
      .send({ name: "Export User", email: "export.xss@example.com", password: "Password123" });
    const draft = await request(app)
      .post("/api/drafts")
      .set("Authorization", `Bearer ${reg.body.accessToken}`)
      .send({
        title: "Code Export Test",
        content: '```js" onmouseover="alert(1)\nconst arr = [1, 2, 3];\nconsole.log(arr[0]);\n```'
      });
    const htmlExp = await request(app)
      .get(`/api/export/${draft.body._id}?format=html`)
      .set("Authorization", `Bearer ${reg.body.accessToken}`);
    expect(htmlExp.status).toBe(200);
    expect(htmlExp.text).not.toContain('data-lang="js" onmouseover=');

    const pdfExp = await request(app)
      .get(`/api/export/${draft.body._id}?format=pdf`)
      .set("Authorization", `Bearer ${reg.body.accessToken}`);
    expect(pdfExp.status).toBe(200);
    expect(pdfExp.headers["content-type"]).toContain("application/pdf");
  });

  it("defaults ENABLE_CODE_EXECUTION=false in production, blocks sandbox escapes, and preserves arr[0] in editorAgent", async () => {
    const prodDefaults = validateEnvConfig({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "a".repeat(40),
      JWT_REFRESH_SECRET: "b".repeat(40)
    });
    expect(prodDefaults.ok).toBe(true);
    expect(prodDefaults.env.ENABLE_CODE_EXECUTION).toBe(false);

    const prodExplicit = validateEnvConfig({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "a".repeat(40),
      JWT_REFRESH_SECRET: "b".repeat(40),
      ENABLE_CODE_EXECUTION: "true"
    });
    expect(prodExplicit.env.ENABLE_CODE_EXECUTION).toBe(true);

    // Block _orig_import leak escape in Python sandbox
    const pyLeak = await validateCodeSnippet({
      language: "python",
      code: "print(open.__globals__['_orig_import']('os').getcwd())"
    });
    expect(pyLeak.status).toBe("execution_failed");

    // Block dynamic import() and process.getBuiltinModule in JS sandbox
    const jsDyn = await validateCodeSnippet({
      language: "javascript",
      code: "import('node:fs').then(fs => console.log(fs.readdirSync('.')))"
    });
    expect(jsDyn.status).toBe("execution_failed");

    const jsBuiltin = await validateCodeSnippet({
      language: "javascript",
      code: "const fs = process.getBuiltinModule('fs'); console.log(fs.readdirSync('.'));"
    });
    expect(jsBuiltin.status).toBe("execution_failed");

    // Editor agent preserves array indexing inside fenced & inline code blocks while cleaning stray prose [1]
    const editRes = await runEditorAgent({
      userId: "000000000000000000000001",
      jobId: "000000000000000000000002",
      title: "Arrays",
      draftMarkdown: "Intro fact [1]. Use `items[0]` to read first item.\n\n```js\nconst first = arr[0];\nconst second = arr[1];\n```",
      preferredProvider: "auto",
      spentBudgetUsd: 0
    });
    expect(editRes.finalMarkdown).toContain("arr[0]");
    expect(editRes.finalMarkdown).toContain("arr[1]");
    expect(editRes.finalMarkdown).toContain("`items[0]`");
    expect(editRes.finalMarkdown).not.toContain("Intro fact [1]");

    // Verify jwt sign token with wrong secret fails
    const badTok = jwt.sign({ sub: "123", type: "access" }, "wrong_secret_value_123456");
    expect((await request(app).get("/api/auth/me").set("Authorization", `Bearer ${badTok}`)).status).toBe(401);
  });
});
