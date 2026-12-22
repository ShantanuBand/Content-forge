import { describe, it, expect, afterAll } from "vitest";
import { spawn } from "child_process";
import crypto from "crypto";
import path from "path";
import { fileURLToPath } from "url";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import { validateEnvConfig } from "../config/env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(__dirname, "..");

let mongoServer = null;
let prodChild = null;

afterAll(async () => {
  if (prodChild && !prodChild.killed) {
    prodChild.kill("SIGKILL");
  }
  await mongoose.disconnect().catch(() => {});
  if (mongoServer) {
    await mongoServer.stop();
  }
});

describe("Environment Variable Configuration & Production Startup Validation", () => {
  it("rejects missing, short, identical, or placeholder JWT secrets in production", () => {
    const missing = validateEnvConfig({ NODE_ENV: "production" });
    expect(missing.ok).toBe(false);
    expect(missing.errors[0]).toContain("FATAL: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set in production.");

    const tooShort = validateEnvConfig({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "short_secret_16chars",
      JWT_REFRESH_SECRET: "other_secret_16chars"
    });
    expect(tooShort.ok).toBe(false);
    expect(tooShort.errors.some((e) => e.includes("at least 32 characters"))).toBe(true);

    const identical = validateEnvConfig({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "a".repeat(48),
      JWT_REFRESH_SECRET: "a".repeat(48)
    });
    expect(identical.ok).toBe(false);
    expect(identical.errors.some((e) => e.includes("must be distinct values"))).toBe(true);

    const placeholder = validateEnvConfig({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: "replace_with_a_strong_random_secret_min_32_chars",
      JWT_REFRESH_SECRET: "replace_with_a_different_strong_random_secret_min_32_chars"
    });
    expect(placeholder.ok).toBe(false);
    expect(placeholder.errors.some((e) => e.includes("Placeholder JWT secrets"))).toBe(true);
  });

  it("accepts distinct strong secrets in production and rejects server.js startup when missing", async () => {
    const accessSecret = crypto.randomBytes(48).toString("hex");
    const refreshSecret = crypto.randomBytes(48).toString("hex");

    const valid = validateEnvConfig({
      NODE_ENV: "production",
      JWT_ACCESS_SECRET: accessSecret,
      JWT_REFRESH_SECRET: refreshSecret,
      MONGO_URI: "mongodb://127.0.0.1:27017/contentforge"
    });
    expect(valid.ok).toBe(true);
    expect(valid.env.USING_EPHEMERAL_JWT).toBe(false);

    // Spawn real server.js with NODE_ENV=production and NO JWT secrets -> must fail fast with code 1
    const failExit = await new Promise((resolve) => {
      let stderr = "";
      const child = spawn(process.execPath, ["server.js"], {
        cwd: BACKEND_DIR,
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "production",
          PORT: "5198"
        },
        stdio: ["ignore", "pipe", "pipe"]
      });
      child.stderr.on("data", (d) => {
        stderr += d.toString("utf8");
      });
      child.on("close", (code) => resolve({ code, stderr }));
    });
    expect(failExit.code).toBe(1);
    expect(failExit.stderr).toContain("FATAL: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set in production.");
  });

  it("starts production server cleanly with valid distinct secrets and completes register/login/refresh auth", async () => {
    let mongoUri = process.env.TEST_MONGO_URI;
    if (!mongoUri) {
      mongoServer = await MongoMemoryServer.create({ binary: { version: "7.0.14" } });
      mongoUri = mongoServer.getUri();
    }

    const accessSecret = crypto.randomBytes(48).toString("hex");
    const refreshSecret = crypto.randomBytes(48).toString("hex");
    const testPort = 5199;

    prodChild = spawn(process.execPath, ["server.js"], {
      cwd: BACKEND_DIR,
      env: {
        PATH: process.env.PATH,
        SYSTEMROOT: process.env.SYSTEMROOT,
        NODE_ENV: "production",
        PORT: String(testPort),
        MONGO_URI: mongoUri,
        JWT_ACCESS_SECRET: accessSecret,
        JWT_REFRESH_SECRET: refreshSecret,
        CORS_ORIGINS: `http://127.0.0.1:${testPort}`
      },
      stdio: ["ignore", "pipe", "pipe"]
    });

    let ready = false;
    let bootStderr = "";
    prodChild.stderr.on("data", (d) => {
      bootStderr += d.toString("utf8");
    });

    for (let i = 0; i < 30; i += 1) {
      try {
        const res = await fetch(`http://127.0.0.1:${testPort}/api/health`);
        if (res.ok) {
          const body = await res.json();
          if (body.database?.connected) {
            ready = true;
            break;
          }
        }
      } catch {
        // wait for startup
      }
      await new Promise((r) => setTimeout(r, 300));
    }

    expect(ready, `Production boot stderr: ${bootStderr}`).toBe(true);

    const uniqueEmail = `prod.auth.${Date.now()}@example.com`;
    const reg = await fetch(`http://127.0.0.1:${testPort}/api/auth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Prod Verifier",
        email: uniqueEmail,
        password: "StrongPassword123"
      })
    });
    expect(reg.status).toBe(201);
    const regBody = await reg.json();
    expect(regBody.accessToken).toBeTruthy();
    expect(regBody.refreshToken).toBeTruthy();

    const login = await fetch(`http://127.0.0.1:${testPort}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: uniqueEmail, password: "StrongPassword123" })
    });
    expect(login.status).toBe(200);
    const loginBody = await login.json();

    const refresh = await fetch(`http://127.0.0.1:${testPort}/api/auth/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: loginBody.refreshToken })
    });
    expect(refresh.status).toBe(200);
    const refreshBody = await refresh.json();
    expect(refreshBody.accessToken).toBeTruthy();
    expect(refreshBody.refreshToken).not.toBe(loginBody.refreshToken);

    prodChild.kill("SIGTERM");
    prodChild = null;
  }, 30000);
});
