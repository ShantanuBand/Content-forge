import { env } from "./config/env.js";
import mongoose from "mongoose";
import app from "./app.js";
import { logger } from "./config/logger.js";
import { runSafeStartupMigration } from "./services/migrationService.js";
import { initializeQueues, shutdownQueues } from "./queues/queueService.js";
import {
  validateMongoUri,
  classifyMongoError,
  setDatabaseErrorState
} from "./services/dbService.js";

if (env.USING_EPHEMERAL_JWT && env.NODE_ENV !== "test") {
  logger.warn(
    "JWT_ACCESS_SECRET / JWT_REFRESH_SECRET not set in .env; using ephemeral dev secrets (tokens reset on restart)"
  );
}

mongoose.connection.on("connected", () => {
  setDatabaseErrorState(null);
});

mongoose.connection.on("disconnected", () => {
  logger.warn("MongoDB disconnected");
});

mongoose.connection.on("error", (err) => {
  const classified = classifyMongoError(err);
  setDatabaseErrorState(err);
  logger.error({ category: classified.category, detail: classified.safeMessage }, "MongoDB runtime error");
});

async function connectMongoWithDiagnostics() {
  const validation = validateMongoUri(env.MONGO_URI);
  if (!validation.valid) {
    setDatabaseErrorState(new Error(validation.reason));
    if (env.NODE_ENV === "production") {
      logger.error({ reason: validation.reason }, "MONGO_URI invalid or missing in production");
    } else {
      logger.warn({ reason: validation.reason }, "MONGO_URI not configured; DB routes will return 503");
    }
    return false;
  }

  try {
    await mongoose.connect(env.MONGO_URI.trim(), {
      serverSelectionTimeoutMS: 8000
    });
    setDatabaseErrorState(null);
    logger.info({ srv: validation.isSrv }, "MongoDB connected");
    await runSafeStartupMigration();
    return true;
  } catch (err) {
    const classified = classifyMongoError(err);
    setDatabaseErrorState(err);
    logger.error(
      { category: classified.category, detail: classified.safeMessage },
      "MongoDB connection error"
    );
    return false;
  }
}

async function startServer() {
  await connectMongoWithDiagnostics();
  await initializeQueues();

  const server = app.listen(env.PORT, "0.0.0.0", () => {
    logger.info({ port: env.PORT }, `ContentForge server running on port ${env.PORT}`);
  });

  const gracefulShutdown = async (signal) => {
    logger.info({ signal }, "Shutting down gracefully");
    server.close(async () => {
      await shutdownQueues();
      await mongoose.disconnect().catch(() => {});
      process.exit(0);
    });
  };

  process.on("SIGTERM", () => gracefulShutdown("SIGTERM"));
  process.on("SIGINT", () => gracefulShutdown("SIGINT"));
}

startServer();
