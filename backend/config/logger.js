import pino from "pino";
import { env } from "./env.js";

const redactPaths = [
  "req.headers.authorization",
  "req.headers.cookie",
  "req.query.key",
  "res.headers['set-cookie']",
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.tokenHash",
  "*.refreshTokenHash",
  "*.replacedByTokenHash",
  "*.accessToken",
  "*.refreshToken",
  "*.apiKey",
  "*.GROQ_API_KEY",
  "*.GEMINI_API_KEY",
  "*.GOOGLE_API_KEY",
  "*.GEMINI_KEY",
  "*.OPENAI_API_KEY",
  "*.MONGO_URI",
  "*.REDIS_URL",
  "*.JWT_ACCESS_SECRET",
  "*.JWT_REFRESH_SECRET",
  "*.SESSION_SECRET",
  "*.RENDER_API_KEY",
  "password",
  "refreshToken",
  "accessToken"
];

export const logger = pino({
  level:
    env.NODE_ENV === "test"
      ? "silent"
      : env.LOG_LEVEL || (env.NODE_ENV === "production" ? "info" : "debug"),
  redact: {
    paths: redactPaths,
    censor: "[REDACTED]"
  },
  base: {
    service: "contentforge-api",
    env: env.NODE_ENV
  },
  timestamp: pino.stdTimeFunctions.isoTime
});

export function redactSensitiveText(input) {
  if (typeof input !== "string") return input;
  return input
    .replace(/gsk_[A-Za-z0-9_-]{10,}/g, "[REDACTED_GROQ_KEY]")
    .replace(/sk-(?:proj-)?[A-Za-z0-9_-]{10,}/g, "[REDACTED_OPENAI_KEY]")
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, "[REDACTED_GEMINI_KEY]")
    .replace(/(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{15,}|github_pat_[A-Za-z0-9_]{20,}/g, "[REDACTED_GITHUB_TOKEN]")
    .replace(/rnd_[A-Za-z0-9]{15,}/g, "[REDACTED_RENDER_KEY]")
    .replace(/mongodb(\+srv)?:\/\/[^@\s]+@/gi, "mongodb$1://[REDACTED]@")
    .replace(/rediss?:\/\/[^@\s]+@/gi, "redis://[REDACTED]@")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, "[REDACTED_JWT]")
    .replace(/([?&]key=)[^&\s]+/gi, "$1[REDACTED]")
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED_PRIVATE_KEY]");
}
