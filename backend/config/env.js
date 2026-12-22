import dotenv from "dotenv";
import crypto from "crypto";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGO_URI: z.string().optional(),
  REDIS_URL: z.string().optional(),
  JWT_ACCESS_SECRET: z.string().min(16).optional(),
  JWT_REFRESH_SECRET: z.string().min(16).optional(),
  JWT_ACCESS_EXPIRES_IN: z.string().default("15m"),
  JWT_REFRESH_EXPIRES_DAYS: z.coerce.number().int().positive().default(7),
  CORS_ORIGINS: z.string().default("http://localhost:5173,http://localhost:5000"),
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
  ENABLE_CODE_EXECUTION: z
    .string()
    .optional()
    .transform((v) => v !== "false"),
  CODE_EXEC_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
  CODE_EXEC_MAX_MEMORY_MB: z.coerce.number().int().positive().default(64),
  PYTHON_EXECUTABLE: z.string().trim().optional(),
  MAX_UPLOAD_SIZE_MB: z.coerce.number().positive().default(10)
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const data = parsed.data;

if (data.NODE_ENV === "production") {
  if (!data.JWT_ACCESS_SECRET || !data.JWT_REFRESH_SECRET) {
    console.error("FATAL: JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must be set in production.");
    process.exit(1);
  }
}

// Ephemeral fallback secrets for local dev/test only (never committed)
const ephemeralAccess = crypto.randomBytes(32).toString("hex");
const ephemeralRefresh = crypto.randomBytes(32).toString("hex");

export const env = {
  ...data,
  JWT_ACCESS_SECRET: data.JWT_ACCESS_SECRET || ephemeralAccess,
  JWT_REFRESH_SECRET: data.JWT_REFRESH_SECRET || ephemeralRefresh,
  USING_EPHEMERAL_JWT: !data.JWT_ACCESS_SECRET || !data.JWT_REFRESH_SECRET,
  CORS_ORIGIN_LIST: data.CORS_ORIGINS.split(",")
    .map((o) => o.trim())
    .filter(Boolean),
  GEMINI_KEY: data.GEMINI_API_KEY || data.GOOGLE_API_KEY || ""
};
