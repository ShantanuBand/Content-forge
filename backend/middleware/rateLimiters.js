import { rateLimit } from "express-rate-limit";
import { env } from "../config/env.js";

const isTest = env.NODE_ENV === "test";

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: isTest ? 5000 : 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "RATE_LIMIT_EXCEEDED",
    message: "Too many requests. Please slow down and try again shortly."
  }
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 2000 : 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "AUTH_RATE_LIMIT",
    message: "Too many authentication attempts. Please try again later."
  }
});

export const aiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: isTest ? 1000 : 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    code: "AI_RATE_LIMIT",
    message: "AI generation rate limit reached. Please wait before submitting more jobs."
  }
});
