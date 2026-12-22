import mongoose from "mongoose";
import app from "./app.js";
import { env } from "./config/env.js";
import { logger } from "./config/logger.js";
import { runSafeStartupMigration } from "./services/migrationService.js";
import { initializeQueues, shutdownQueues } from "./queues/queueService.js";

if (env.USING_EPHEMERAL_JWT && env.NODE_ENV !== "test") {
  logger.warn(
    "JWT_ACCESS_SECRET / JWT_REFRESH_SECRET not set in .env; using ephemeral dev secrets (tokens reset on restart)"
  );
}

async function startServer() {
  if (env.MONGO_URI) {
    try {
      await mongoose.connect(env.MONGO_URI, {
        serverSelectionTimeoutMS: 8000
      });
      logger.info("MongoDB connected");
      await runSafeStartupMigration();
    } catch (err) {
      logger.error({ err: err.message }, "MongoDB connection error");
    }
  } else {
    logger.warn("MONGO_URI is not configured; database operations will fail until configured");
  }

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
