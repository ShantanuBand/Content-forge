import express from "express";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { getDatabaseErrorState } from "../services/dbService.js";

const router = express.Router();

let queueStatusProvider = () => ({ mode: "in-memory-fallback", redisConnected: false });
let providerHealthGetter = () => ({});

export function setHealthProviders({ getQueueStatus, getProviderHealth }) {
  if (getQueueStatus) queueStatusProvider = getQueueStatus;
  if (getProviderHealth) providerHealthGetter = getProviderHealth;
}

// Explicit liveness probe: verifies Express process is responsive
router.get("/live", (_req, res) => {
  res.status(200).json({
    status: "alive",
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV
  });
});

// Combined status endpoint: never reports "ok" / fully operational when MongoDB is disconnected
router.get("/", (_req, res) => {
  const dbState = mongoose.connection.readyState;
  const dbStates = { 0: "disconnected", 1: "connected", 2: "connecting", 3: "disconnecting" };
  const dbConnected = dbState === 1;
  const dbErr = getDatabaseErrorState();
  const queue = queueStatusProvider();

  res.status(200).json({
    status: dbConnected ? "ok" : "degraded",
    operational: dbConnected,
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV,
    database: {
      status: dbStates[dbState] || "unknown",
      connected: dbConnected,
      ...(dbConnected ? {} : dbErr.category ? { errorCategory: dbErr.category, lastError: dbErr.message } : {})
    },
    queue: {
      ...queue,
      durable: Boolean(queue?.redisConnected)
    },
    vectorSearchMode: env.USE_ATLAS_VECTOR_SEARCH ? "atlas_vector_search" : "in_process_cosine_hybrid",
    codeExecutionEnabled: env.ENABLE_CODE_EXECUTION,
    providers: providerHealthGetter()
  });
});

// Strict readiness probe: returns HTTP 503 whenever critical MongoDB dependency is unavailable
router.get("/ready", (_req, res) => {
  const dbConnected = mongoose.connection.readyState === 1;
  if (!dbConnected) {
    const dbErr = getDatabaseErrorState();
    return res.status(503).json({
      status: "not_ready",
      reason: "Database disconnected",
      ...(dbErr.category ? { errorCategory: dbErr.category, detail: dbErr.message } : {})
    });
  }
  return res.status(200).json({
    status: "ready",
    database: "connected",
    queue: queueStatusProvider()
  });
});

export default router;
