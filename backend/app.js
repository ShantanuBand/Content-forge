import express from "express";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import path from "path";
import { fileURLToPath } from "url";
import swaggerUi from "swagger-ui-express";

import { env } from "./config/env.js";
import { swaggerSpec } from "./config/swagger.js";
import { sanitizeNoSqlMiddleware } from "./utils/security.js";
import { apiRateLimiter } from "./middleware/rateLimiters.js";
import { AppError, errorHandler, notFoundHandler } from "./middleware/errorHandler.js";
import { requireDatabaseReady } from "./services/dbService.js";

import healthRoutes, { setHealthProviders } from "./routes/healthRoutes.js";
import authRoutes from "./routes/authRoutes.js";
import draftRoutes from "./routes/draftRoutes.js";
import documentRoutes from "./routes/documentRoutes.js";
import generationRoutes from "./routes/generationRoutes.js";
import aiRoutes from "./routes/aiRoutes.js";
import codeRoutes from "./routes/codeRoutes.js";
import analyticsRoutes from "./routes/analyticsRoutes.js";
import exportRoutes from "./routes/exportRoutes.js";
import publicRoutes from "./routes/publicRoutes.js";

import { getQueueStatus } from "./queues/queueService.js";
import { getProviderHealthSnapshot } from "./services/ai/providerRouter.js";

setHealthProviders({
  getQueueStatus,
  getProviderHealth: getProviderHealthSnapshot
});

const app = express();

app.set("trust proxy", 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:", "blob:"],
        connectSrc: ["'self'"],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'none'"]
      }
    },
    crossOriginEmbedderPolicy: false
  })
);

function isTrustedSameOriginHost(hostHeader = "") {
  if (!hostHeader) return false;
  const hostname = hostHeader.split(":")[0].toLowerCase();
  if (hostname === "localhost" || hostname === "127.0.0.1") return true;
  if (hostname.endsWith(".onrender.com")) return true;
  if (env.RENDER_EXTERNAL_URL) {
    try {
      if (new URL(env.RENDER_EXTERNAL_URL).hostname.toLowerCase() === hostname) return true;
    } catch {
      // ignore invalid URL
    }
  }
  return env.CORS_ORIGIN_LIST.some((origin) => {
    try {
      return new URL(origin).hostname.toLowerCase() === hostname;
    } catch {
      return false;
    }
  });
}

/**
 * Scoped API CORS middleware:
 * - Allows non-browser clients (no Origin header) and trusted same-origin requests.
 * - Allows explicitly allowlisted origins from CORS_ORIGINS and RENDER_EXTERNAL_URL.
 * - Rejects unauthorized cross-origin requests with HTTP 403 (never 500), and never blocks static assets.
 */
const apiCorsMiddleware = cors((req, callback) => {
  const originHeader = req.headers.origin;
  if (!originHeader) {
    return callback(null, {
      origin: true,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "Last-Event-ID"]
    });
  }

  const normalizedOrigin = originHeader.replace(/\/+$/, "");
  const hostHeader = req.get("host");
  const proto = req.protocol || "http";
  const trustedHost = isTrustedSameOriginHost(hostHeader);
  const sameOriginCurrent = trustedHost && hostHeader ? `${proto}://${hostHeader}` : "";
  const sameOriginHttps = trustedHost && hostHeader ? `https://${hostHeader}` : "";

  if (
    normalizedOrigin === sameOriginCurrent ||
    normalizedOrigin === sameOriginHttps ||
    env.CORS_ORIGIN_LIST.includes(normalizedOrigin)
  ) {
    return callback(null, {
      origin: true,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "Last-Event-ID"]
    });
  }

  return callback(new AppError(`CORS policy blocked origin: ${normalizedOrigin}`, 403, "CORS_FORBIDDEN"));
});

app.use(cookieParser());
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));
app.use(sanitizeNoSqlMiddleware);

// Apply CORS and rate limiting strictly to /api routes so static frontend assets are never blocked
app.use("/api", apiCorsMiddleware);
app.use("/api", apiRateLimiter);

// System, Health & OpenAPI Docs (available regardless of database readiness)
app.use("/api/health", healthRoutes);
app.get("/api/docs.json", (_req, res) => res.json(swaggerSpec));
app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));
app.use("/api/code", codeRoutes);

// Database-dependent Core APIs (fail fast with HTTP 503 if MongoDB is disconnected)
app.use("/api/auth", requireDatabaseReady, authRoutes);
app.use("/api/drafts", requireDatabaseReady, draftRoutes);
app.use("/api/articles", requireDatabaseReady, draftRoutes);
app.use("/api/documents", requireDatabaseReady, documentRoutes);
app.use("/api/generations", requireDatabaseReady, generationRoutes);
app.use("/api/ai", requireDatabaseReady, aiRoutes);
app.use("/api/analytics", requireDatabaseReady, analyticsRoutes);
app.use("/api/export", requireDatabaseReady, exportRoutes);
app.use("/api/public", requireDatabaseReady, publicRoutes);

// Return 404 JSON for unmatched API endpoints
app.use("/api", notFoundHandler);

// ---------- FRONTEND SERVING (Same-Origin Static Assets & SPA Fallback) ----------
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.join(__dirname, "../frontend/dist");

app.use(express.static(distDir));

app.get("*", (req, res, next) => {
  // Never serve index.html for missing JS/CSS/media files in /assets/
  if (req.path.startsWith("/assets/")) {
    return res.status(404).end();
  }
  return res.sendFile(path.join(distDir, "index.html"), (err) => {
    if (err && !res.headersSent) {
      if (err.code === "ENOENT") {
        return res.status(503).json({
          success: false,
          code: "FRONTEND_NOT_BUILT",
          message: "Frontend production bundle not found. Run 'npm run build' in frontend/."
        });
      }
      return next(err);
    }
  });
});

// Centralized Error Handler
app.use(errorHandler);

export default app;
