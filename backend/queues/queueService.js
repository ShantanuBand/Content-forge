import { Queue, Worker } from "bullmq";
import IORedis from "ioredis";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { processDocumentPipeline } from "../services/rag/documentProcessor.js";

let redisConnection = null;
let docQueue = null;
let docWorker = null;
let generationQueue = null;
let generationWorker = null;
let queueMode = "in-memory-fallback";
let generationProcessorRef = null;

export function registerGenerationProcessor(fn) {
  generationProcessorRef = fn;
}

export async function initializeQueues() {
  if (!env.REDIS_URL || env.NODE_ENV === "test") {
    queueMode = "in-memory-fallback";
    logger.info(
      { queueMode },
      "Redis URL not configured; using documented in-memory background worker fallback (jobs are not durable across restarts)"
    );
    return { mode: queueMode, redisConnected: false };
  }

  try {
    redisConnection = new IORedis(env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: true,
      connectTimeout: 4000,
      lazyConnect: true
    });

    redisConnection.on("error", (err) => {
      logger.warn({ err: err.message }, "Redis connection error event");
    });

    await redisConnection.connect();
    await redisConnection.ping();

    docQueue = new Queue("contentforge-documents", { connection: redisConnection });
    docWorker = new Worker(
      "contentforge-documents",
      async (job) => {
        const { documentId, bufferBase64, sourceType, rawUrl, chunkSize, chunkOverlap } = job.data;
        const buffer = bufferBase64 ? Buffer.from(bufferBase64, "base64") : null;
        await processDocumentPipeline({
          documentId,
          buffer,
          sourceType,
          rawUrl,
          chunkSize,
          chunkOverlap
        });
      },
      { connection: redisConnection, concurrency: 2 }
    );

    generationQueue = new Queue("contentforge-generations", { connection: redisConnection });
    generationWorker = new Worker(
      "contentforge-generations",
      async (job) => {
        if (generationProcessorRef) {
          await generationProcessorRef(job.data.jobId, job.data.options || {});
        }
      },
      { connection: redisConnection, concurrency: 2 }
    );

    queueMode = "bullmq-redis";
    logger.info({ queueMode }, "BullMQ + Redis background queues initialized");
    return { mode: queueMode, redisConnected: true };
  } catch (err) {
    logger.warn(
      { err: err.message },
      "Redis connection failed; falling back to in-memory background processing"
    );
    if (redisConnection) {
      await redisConnection.quit().catch(() => {});
      redisConnection = null;
    }
    queueMode = "in-memory-fallback";
    return { mode: queueMode, redisConnected: false };
  }
}

export async function enqueueDocumentProcessing(payload) {
  if (docQueue && queueMode === "bullmq-redis") {
    await docQueue.add("process-document", payload, {
      attempts: 3,
      backoff: { type: "exponential", delay: 2000 },
      removeOnComplete: 50,
      removeOnFail: 50
    });
    return { queued: true, mode: queueMode };
  }

  // In-memory async execution fallback
  setImmediate(async () => {
    try {
      const buffer = payload.bufferBase64 ? Buffer.from(payload.bufferBase64, "base64") : null;
      await processDocumentPipeline({
        documentId: payload.documentId,
        buffer,
        sourceType: payload.sourceType,
        rawUrl: payload.rawUrl,
        chunkSize: payload.chunkSize,
        chunkOverlap: payload.chunkOverlap
      });
    } catch (err) {
      logger.warn({ documentId: payload.documentId, err: err.message }, "In-memory doc worker error");
    }
  });
  return { queued: true, mode: queueMode };
}

export async function enqueueGenerationJob(jobId, options = {}) {
  if (generationQueue && queueMode === "bullmq-redis") {
    const queueJobId = options.startFromStage
      ? `gen-${jobId}-retry-${options.startFromStage}-${Date.now()}`
      : `gen-${jobId}-full`;
    await generationQueue.add(
      "run-generation",
      { jobId, options },
      {
        jobId: queueJobId,
        attempts: 1,
        removeOnComplete: 100,
        removeOnFail: 100
      }
    );
    return { queued: true, mode: queueMode };
  }

  setImmediate(async () => {
    if (generationProcessorRef) {
      await generationProcessorRef(jobId, options).catch((err) =>
        logger.error({ jobId, err: err.message }, "In-memory generation job failed")
      );
    }
  });
  return { queued: true, mode: queueMode };
}

export function getQueueStatus() {
  return {
    mode: queueMode,
    redisConnected: queueMode === "bullmq-redis"
  };
}

export async function shutdownQueues() {
  await Promise.all([
    docWorker?.close().catch(() => {}),
    generationWorker?.close().catch(() => {}),
    docQueue?.close().catch(() => {}),
    generationQueue?.close().catch(() => {}),
    redisConnection?.quit().catch(() => {})
  ]);
}
