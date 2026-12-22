import dotenv from "dotenv";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load .env before schema parsing when not in isolated test mode (never overrides platform-injected vars)
if (process.env.NODE_ENV !== "test") {
  const candidateEnvPaths = [
    path.resolve(process.cwd(), ".env"),
    path.resolve(__dirname, "../.env")
  ];
  for (const envPath of candidateEnvPaths) {
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath, override: false });
    }
  }
}

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).optional(),
  MONGO_URI: z.string().optional(),
  REDIS_URL: z.string().optional(),
  JWT_ACCESS_SECRET: z.string().min(16).optional(),
  JWT_REFRESH_SECRET: z.string().min(16).optional(),
  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().positive().default(7),
  CORS_ORIGINS: z.string().default("http://localhost:5173,http://localhost:5000,https://content-forge-ec9l.onrender.com"),
  RENDER_EXTERNAL_URL: z.string().trim().optional(),
  GROQ_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GOOGLE_API_KEY: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  USE_ATLAS_VECTOR_SEARCH: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  ATLAS_VECTOR_INDEX_NAME: z.string().default("document_chunks_vector_index"),
  EMBEDDING_MODEL: z.string().default("Xenova/all-MiniLM-L6-v2"),
  EMBEDDING_DIMENSIONS: z.coerce.number().int().positive().default(384),
  AI_GENERATION_BUDGET_USD: z.coerce.number().nonnegative().default(0.5),
  ENABLE_CODE_EXECUTION: z.string().optional(),
  CODE_EXEC_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
  CODE_EXEC_MAX_MEMORY_MB: z.coerce.number().int().positive().default(64),
  PYTHON_EXECUTABLE: z.string().trim().optional(),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().positive().default(10)
});

const PLACEHOLDER_PREFIXES = [
  "replace_with_",
  "change_me_",
  "your_secret",
  "example_secret",
  "dummy"
];

function looksLikePlaceholder(secret = "") {
  const lower = secret.toLowerCase();
  return PLACEHOLDER_PREFIXES.some((prefix) => lower.startsWith(prefix) || lower.includes("replace_with"));
}

/**
 * Validates environment variables strictly in production without mutating or printing secrets.
 * Returns { ok, env, errors } so callers or tests can inspect failures safely.
 */
export function validateEnvConfig(rawEnv = process.env) {
  const parsed = envSchema.safeParse(rawEnv);
  if (!parsed.success) {
    return {
      ok: false,
      env: null,
      errors: [`Invalid environment configuration: ${JSON.stringify(parsed.error.flatten().fieldErrors)}`]
    };
  }

  const data = parsed.data;
  const errors = [];

  if (data.NODE_ENV === "production") {
    if (!data.JWT_ACCESS_SECRET || !data.JWT_REFRESH_SECRET) {
      errors.push("FATAL: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set in production.");
    } else {
      if (data.JWT_ACCESS_SECRET.length < 32 || data.JWT_REFRESH_SECRET.length < 32) {
        errors.push(
          "FATAL: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must each be at least 32 characters in production."
        );
      }
      if (data.JWT_ACCESS_SECRET === data.JWT_REFRESH_SECRET) {
        errors.push(
          "FATAL: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be distinct values in production."
        );
      }
      if (looksLikePlaceholder(data.JWT_ACCESS_SECRET) || looksLikePlaceholder(data.JWT_REFRESH_SECRET)) {
        errors.push(
          "FATAL: Placeholder JWT secrets detected in production. Generate cryptographically random secrets."
        );
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, env: null, errors };
  }

  // Ephemeral fallback secrets for local dev/test only (never allowed in production)
  const ephemeralAccess = crypto.randomBytes(32).toString("hex");
  const ephemeralRefresh = crypto.randomBytes(32).toString("hex");

  const corsOriginsSet = new Set(
    data.CORS_ORIGINS.split(",")
      .map((o) => o.trim().replace(/\/+$/, ""))
      .filter(Boolean)
  );
  if (data.RENDER_EXTERNAL_URL) {
    corsOriginsSet.add(data.RENDER_EXTERNAL_URL.replace(/\/+$/, ""));
  }

  const enableCodeExec =
    data.NODE_ENV === "production"
      ? data.ENABLE_CODE_EXECUTION === "true"
      : data.ENABLE_CODE_EXECUTION !== "false";

  return {
    ok: true,
    errors: [],
    env: {
      ...data,
      ENABLE_CODE_EXECUTION: enableCodeExec,
      JWT_ACCESS_SECRET: data.JWT_ACCESS_SECRET || ephemeralAccess,
      JWT_REFRESH_SECRET: data.JWT_REFRESH_SECRET || ephemeralRefresh,
      USING_EPHEMERAL_JWT: !data.JWT_ACCESS_SECRET || !data.JWT_REFRESH_SECRET,
      CORS_ORIGIN_LIST: Array.from(corsOriginsSet),
      GEMINI_KEY: data.GEMINI_API_KEY || data.GOOGLE_API_KEY || ""
    }
  };
}

const bootValidation = validateEnvConfig(process.env);
if (!bootValidation.ok) {
  for (const msg of bootValidation.errors) {
    console.error(msg);
  }
  if (process.env.NODE_ENV === "production") {
    console.error(
      "Generate secrets with: node -e \"console.log(require('crypto').randomBytes(48).toString('hex'))\""
    );
  }
  process.exit(1);
}

export const env = bootValidation.env;
