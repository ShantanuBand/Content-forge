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
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";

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
        connectSrc: ["'self'"]
      }
    },
    crossOriginEmbedderPolicy: false
  })
);

app.use(
  cors({
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      if (env.CORS_ORIGIN_LIST.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error(`CORS policy blocked origin: ${origin}`));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Last-Event-ID"]
  })
);

app.use(cookieParser());
app.use(express.json({ limit: "2mb" }));
app.use(express.urlencoded({ extended: true, limit: "2mb" }));
app.use(sanitizeNoSqlMiddleware);

app.use("/api", apiRateLimiter);

// System & Docs
app.use("/api/health", healthRoutes);
app.get("/api/docs.json", (_req, res) => res.json(swaggerSpec));
app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// Core APIs
app.use("/api/auth", authRoutes);
app.use("/api/drafts", draftRoutes);
app.use("/api/articles", draftRoutes);
app.use("/api/documents", documentRoutes);
app.use("/api/generations", generationRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/code", codeRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/export", exportRoutes);
app.use("/api/public", publicRoutes);

// Return 404 JSON for unmatched API endpoints
app.use("/api", notFoundHandler);

// ---------- FRONTEND SERVING ----------
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const distDir = path.join(__dirname, "../frontend/dist");

app.use(express.static(distDir));

app.get("*", (_req, res) => {
  res.sendFile(path.join(distDir, "index.html"));
});

// Centralized Error Handler
app.use(errorHandler);

export default app;
