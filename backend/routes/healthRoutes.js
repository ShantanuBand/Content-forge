import express from "express";
import mongoose from "mongoose";
import { env } from "../config/env.js";

const router = express.Router();

let queueStatusProvider = () => ({ mode: "in-memory-fallback", redisConnected: false });
let providerHealthGetter = () => ({});

export function setHealthProviders({ getQueueStatus, getProviderHealth }) {
  if (getQueueStatus) queueStatusProvider = getQueueStatus;
  if (getProviderHealth) providerHealthGetter = getProviderHealth;
}

router.get("/", (_req, res) => {
  const dbState = mongoose.connection.readyState;
  const dbStates = { 0: "disconnected", 1: "connected", 2: "connecting", 3: "disconnecting" };
  const queue = queueStatusProvider();

  res.status(200).json({
    status: "ok",
    uptimeSeconds: Math.round(process.uptime()),
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV,
    database: {
      status: dbStates[dbState] || "unknown",
      connected: dbState === 1
    },
    queue,
    vectorSearchMode: env.USE_ATLAS_VECTOR_SEARCH ? "atlas_vector_search" : "in_process_cosine_hybrid",
    codeExecutionEnabled: env.ENABLE_CODE_EXECUTION,
    providers: providerHealthGetter()
  });
});

router.get("/ready", (_req, res) => {
  const dbConnected = mongoose.connection.readyState === 1;
  if (!dbConnected) {
    return res.status(503).json({ status: "not_ready", reason: "Database disconnected" });
  }
  return res.status(200).json({ status: "ready" });
});

export default router;
