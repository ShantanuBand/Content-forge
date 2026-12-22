import mongoose from "mongoose";
import { redactSensitiveText } from "../config/logger.js";

let lastDbErrorState = {
  category: null,
  message: "",
  occurredAt: null
};

export function setDatabaseErrorState(err = null) {
  if (!err) {
    lastDbErrorState = { category: null, message: "", occurredAt: null };
    return;
  }
  const classified = classifyMongoError(err);
  lastDbErrorState = {
    category: classified.category,
    message: classified.safeMessage,
    occurredAt: new Date().toISOString()
  };
}

export function getDatabaseErrorState() {
  return { ...lastDbErrorState };
}

/**
 * Validates MONGO_URI scheme and hostname syntax without logging or returning embedded credentials.
 */
export function validateMongoUri(uri) {
  if (!uri || typeof uri !== "string" || !uri.trim()) {
    return { valid: false, reason: "MONGO_URI is empty or not configured" };
  }
  const trimmed = uri.trim();
  if (!trimmed.startsWith("mongodb://") && !trimmed.startsWith("mongodb+srv://")) {
    return {
      valid: false,
      reason: "Invalid MONGO_URI scheme: must start with 'mongodb://' or 'mongodb+srv://'"
    };
  }
  try {
    const normalizedForUrl = trimmed.replace(/^mongodb(\+srv)?:\/\//i, "https://");
    const parsed = new URL(normalizedForUrl);
    if (!parsed.hostname) {
      return { valid: false, reason: "Invalid MONGO_URI: missing database hostname" };
    }
    return { valid: true, isSrv: trimmed.startsWith("mongodb+srv://"), hostname: parsed.hostname };
  } catch {
    return { valid: false, reason: "Malformed MONGO_URI connection string syntax" };
  }
}

/**
 * Distinguishes DNS lookup (SRV/ENOTFOUND), authentication, and network/allowlist failures cleanly.
 */
export function classifyMongoError(err) {
  const raw = redactSensitiveText(String(err?.message || err || "Unknown MongoDB error"));
  const lower = raw.toLowerCase();
  const code = err?.code;

  if (
    lower.includes("enotfound") ||
    lower.includes("eai_again") ||
    lower.includes("querysrv") ||
    lower.includes("erefused") ||
    err?.syscall === "querySrv"
  ) {
    return {
      category: "dns_resolution_error",
      safeMessage: `MongoDB DNS resolution failed (${raw}). Verify the cluster hostname in MONGO_URI or use a standard mongodb:// seedlist URI.`
    };
  }

  if (
    code === 18 ||
    code === 8000 ||
    lower.includes("authentication failed") ||
    lower.includes("bad auth") ||
    lower.includes("auth failed") ||
    lower.includes("scram")
  ) {
    return {
      category: "auth_error",
      safeMessage: `MongoDB authentication failed (${raw}). Verify database username, URL-encoded password, and authSource in MONGO_URI.`
    };
  }

  if (
    lower.includes("econnrefused") ||
    lower.includes("etimedout") ||
    lower.includes("mongoserverselectionerror") ||
    lower.includes("server selection") ||
    lower.includes("ssl") ||
    lower.includes("tls") ||
    lower.includes("whitelist")
  ) {
    return {
      category: "network_access_error",
      safeMessage: `MongoDB network connection failed (${raw}). Ensure MongoDB Atlas Network Access allows Render outbound IPs (0.0.0.0/0) or target host is reachable.`
    };
  }

  return {
    category: "database_connection_error",
    safeMessage: raw
  };
}

/**
 * Express middleware that fails fast with HTTP 503 when MongoDB is disconnected
 * so database-dependent endpoints never hang or return false success.
 */
export function requireDatabaseReady(req, res, next) {
  if (mongoose.connection.readyState === 1) {
    return next();
  }
  return res.status(503).json({
    success: false,
    code: "DATABASE_UNAVAILABLE",
    message:
      "Database service is currently unavailable. Verify MONGO_URI and MongoDB connectivity.",
    ...(lastDbErrorState.category ? { errorCategory: lastDbErrorState.category } : {})
  });
}
