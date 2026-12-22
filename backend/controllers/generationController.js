import mongoose from "mongoose";
import { z } from "zod";
import GenerationJob from "../models/GenerationJob.js";
import AgentExecution from "../models/AgentExecution.js";
import Citation from "../models/Citation.js";
import CodeValidationResult from "../models/CodeValidationResult.js";
import { AppError } from "../middleware/errorHandler.js";
import {
  createGenerationJob,
  executeGenerationPipeline,
  cancelGenerationJob,
  subscribeToJobEvents,
  PIPELINE_STAGES
} from "../services/agents/orchestrator.js";
import { enqueueGenerationJob, registerGenerationProcessor } from "../queues/queueService.js";

registerGenerationProcessor(executeGenerationPipeline);

export const startGenerationSchema = z.object({
  topic: z.string().trim().min(2, "Topic must be at least 2 characters").max(400),
  articleType: z
    .enum(["tutorial", "deep-dive", "architecture", "guide", "reference", "overview"])
    .default("guide"),
  audience: z.string().trim().max(120).default("software engineers"),
  difficulty: z.enum(["beginner", "intermediate", "advanced"]).default("intermediate"),
  tone: z
    .enum(["technical", "conversational", "academic", "concise", "tutorial"])
    .default("technical"),
  selectedDocumentIds: z.array(z.string()).max(20).default([]),
  preferredProvider: z.enum(["auto", "groq", "gemini", "openai"]).default("auto"),
  autoSaveDraft: z.boolean().default(false)
});

const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);

export const startGeneration = async (req, res, next) => {
  try {
    const {
      topic,
      articleType,
      audience,
      difficulty,
      tone,
      selectedDocumentIds,
      preferredProvider,
      autoSaveDraft
    } = req.body;

    const validDocIds = selectedDocumentIds.filter((id) => isValidId(id));

    const { job, deduplicated } = await createGenerationJob({
      userId: req.user.id,
      topic,
      articleType,
      audience,
      difficulty,
      tone,
      selectedDocumentIds: validDocIds,
      preferredProvider
    });

    if (!deduplicated) {
      await enqueueGenerationJob(job._id.toString(), { autoSaveDraft });
    }

    res.status(202).json({
      success: true,
      jobId: job._id.toString(),
      deduplicated,
      job
    });
  } catch (err) {
    next(err);
  }
};

export const streamGenerationEvents = async (req, res, next) => {
  try {
    const { jobId } = req.params;
    if (!isValidId(jobId)) {
      return next(new AppError("Invalid Job ID", 400, "INVALID_ID"));
    }

    const job = await GenerationJob.findById(jobId).lean();
    if (!job) return next(new AppError("Generation job not found", 404, "NOT_FOUND"));
    if (job.userId.toString() !== req.user.id) {
      return next(new AppError("Forbidden", 403, "FORBIDDEN"));
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const lastEventId = parseInt(
      req.headers["last-event-id"] || req.query.lastEventId || "0",
      10
    );

    const writeSse = (event) => {
      if (res.writableEnded) return;
      if (event.eventId) {
        res.write(`id: ${event.eventId}\n`);
      }
      res.write(`event: ${event.type}\n`);
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };

    // Replay missed persisted events for reconnect support
    for (const ev of job.events || []) {
      if (!lastEventId || ev.eventId > lastEventId) {
        writeSse(ev);
      }
    }

    if (["completed", "failed", "cancelled"].includes(job.status)) {
      writeSse({
        type: "stream_end",
        stage: job.currentStage,
        data: { status: job.status },
        timestamp: new Date()
      });
      res.end();
      return;
    }

    const unsubscribe = subscribeToJobEvents(jobId, (event) => {
      writeSse(event);
      if (["job_completed", "job_cancelled", "stage_failed"].includes(event.type)) {
        setTimeout(() => {
          if (!res.writableEnded) {
            writeSse({ type: "stream_end", timestamp: new Date() });
            res.end();
          }
        }, 50);
      }
    });

    const heartbeat = setInterval(() => {
      if (!res.writableEnded) {
        res.write(": heartbeat\n\n");
      }
    }, 15000);

    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  } catch (err) {
    next(err);
  }
};

export const getGenerationJob = async (req, res, next) => {
  try {
    const { jobId } = req.params;
    if (!isValidId(jobId)) return next(new AppError("Invalid Job ID", 400, "INVALID_ID"));

    const job = await GenerationJob.findById(jobId).lean();
    if (!job) return next(new AppError("Generation job not found", 404, "NOT_FOUND"));
    if (job.userId.toString() !== req.user.id) {
      return next(new AppError("Forbidden", 403, "FORBIDDEN"));
    }

    const [executions, citations, codeValidations] = await Promise.all([
      AgentExecution.find({ jobId: job._id }).sort({ createdAt: 1 }).lean(),
      Citation.find({ jobId: job._id }).sort({ citationNumber: 1 }).lean(),
      CodeValidationResult.find({ jobId: job._id }).sort({ blockIndex: 1 }).lean()
    ]);

    res.status(200).json({
      success: true,
      job,
      executions,
      citations,
      codeValidations
    });
  } catch (err) {
    next(err);
  }
};

export const listGenerationJobs = async (req, res, next) => {
  try {
    const limit = Math.min(30, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const jobs = await GenerationJob.find({ userId: req.user.id })
      .select(
        "topic articleType difficulty tone status currentStage totalDurationMs totalTokens estimatedCostUsd resultDraftId createdAt updatedAt partialTitle"
      )
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();

    res.status(200).json({ success: true, jobs });
  } catch (err) {
    next(err);
  }
};

export const cancelGeneration = async (req, res, next) => {
  try {
    const { jobId } = req.params;
    if (!isValidId(jobId)) return next(new AppError("Invalid Job ID", 400, "INVALID_ID"));

    const job = await cancelGenerationJob(jobId, req.user.id);
    if (!job) return next(new AppError("Generation job not found", 404, "NOT_FOUND"));

    res.status(200).json({
      success: true,
      message: "Generation cancellation requested",
      job
    });
  } catch (err) {
    next(err);
  }
};

export const retryStage = async (req, res, next) => {
  try {
    const { jobId, stageName } = req.params;
    if (!isValidId(jobId)) return next(new AppError("Invalid Job ID", 400, "INVALID_ID"));
    if (!PIPELINE_STAGES.some((s) => s.name === stageName)) {
      return next(new AppError("Unknown pipeline stage", 400, "INVALID_STAGE"));
    }

    const job = await GenerationJob.findById(jobId);
    if (!job) return next(new AppError("Generation job not found", 404, "NOT_FOUND"));
    if (job.userId.toString() !== req.user.id) {
      return next(new AppError("Forbidden", 403, "FORBIDDEN"));
    }

    if (job.status === "running") {
      return next(new AppError("Job is currently running", 409, "JOB_RUNNING"));
    }

    await enqueueGenerationJob(job._id.toString(), { startFromStage: stageName });

    res.status(202).json({
      success: true,
      message: `Retrying pipeline from stage '${stageName}'`,
      jobId: job._id.toString()
    });
  } catch (err) {
    next(err);
  }
};
