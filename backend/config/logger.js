import pino from "pino";
import { env } from "./env.js";

const redactPaths = [
  "req.headers.authorization",
  "req.headers.cookie",
  "res.headers['set-cookie']",
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "*.apiKey",
  "*.GROQ_API_KEY",
  "*.GEMINI_API_KEY",
  "*.OPENAI_API_KEY",
  "*.MONGO_URI",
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
    .replace(/sk-[A-Za-z0-9_-]{10,}/g, "[REDACTED_OPENAI_KEY]")
    .replace(/AIza[A-Za-z0-9_-]{10,}/g, "[REDACTED_GEMINI_KEY]")
    .replace(/mongodb(\+srv)?:\/\/[^@\s]+@/gi, "mongodb$1://[REDACTED]@")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]");
}
