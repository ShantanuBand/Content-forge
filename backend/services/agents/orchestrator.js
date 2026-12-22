import { EventEmitter } from "events";
import GenerationJob from "../../models/GenerationJob.js";
import AgentExecution from "../../models/AgentExecution.js";
import Citation from "../../models/Citation.js";
import CodeValidationResult from "../../models/CodeValidationResult.js";
import Draft from "../../models/Draft.js";
import ArticleVersion from "../../models/ArticleVersion.js";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import { sha256 } from "../../utils/security.js";
import { runTopicUnderstanding, runKnowledgeRetrieval } from "./researchAgent.js";
import { runPlanningAgent } from "./planningAgent.js";
import { runWritingAgent } from "./writingAgent.js";
import { runVerificationAgent } from "./verificationAgent.js";
import { runCodeValidationAgent } from "./codeValidationAgent.js";
import { runEditorAgent } from "./editorAgent.js";

export const PIPELINE_STAGES = [
  { name: "understanding_topic", label: "Understanding topic" },
  { name: "retrieving_references", label: "Retrieving reference materials" },
  { name: "preparing_outline", label: "Preparing article outline" },
  { name: "generating_content", label: "Generating technical content" },
  { name: "verifying_claims", label: "Verifying factual claims" },
  { name: "validating_code", label: "Validating code examples" },
  { name: "editing_formatting", label: "Editing and formatting" },
  { name: "finalizing_article", label: "Finalizing article" }
];

const jobBus = new EventEmitter();
jobBus.setMaxListeners(200);

const activeControllers = new Map(); // jobId -> AbortController

export function subscribeToJobEvents(jobId, listener) {
  const channel = `job:${jobId}`;
  jobBus.on(channel, listener);
  return () => jobBus.off(channel, listener);
}

async function emitJobEvent(job, { type, stage = null, message = "", data = null, persist = true }) {
  const event = {
    eventId: (job.events?.length || 0) + 1,
    type,
    stage,
    message,
    data,
    timestamp: new Date()
  };

  if (persist) {
    job.events.push(event);
    await job.save();
  }

  jobBus.emit(`job:${job._id.toString()}`, event);
  return event;
}

function setStageState(job, stageName, patch) {
  const stage = job.stages.find((s) => s.name === stageName);
  if (stage) {
    Object.assign(stage, patch);
  }
}

async function recordAgentExecution({
  job,
  stageName,
  agentName,
  status,
  attempt,
  inputSummary,
  outputData,
  aiUsage,
  latencyMs,
  errorMessage = "",
  startedAt,
  completedAt
}) {
  await AgentExecution.create({
    jobId: job._id,
    userId: job.userId,
    stageName,
    agentName,
    status,
    attempt,
    inputSummary,
    outputData,
    provider: aiUsage?.provider || "",
    model: aiUsage?.model || "",
    promptTokens: aiUsage?.promptTokens || 0,
    completionTokens: aiUsage?.completionTokens || 0,
    totalTokens: aiUsage?.totalTokens || 0,
    estimatedCostUsd: aiUsage?.estimatedCostUsd || 0,
    latencyMs,
    errorMessage,
    startedAt,
    completedAt
  });
}

function accumulateUsage(job, stageName, aiUsage) {
  if (!aiUsage) return;
  job.totalTokens = (job.totalTokens || 0) + (aiUsage.totalTokens || 0);
  job.estimatedCostUsd = Number(
    ((job.estimatedCostUsd || 0) + (aiUsage.estimatedCostUsd || 0)).toFixed(6)
  );
  setStageState(job, stageName, {
    provider: aiUsage.provider || "",
    model: aiUsage.model || "",
    tokenUsage: {
      promptTokens: aiUsage.promptTokens || 0,
      completionTokens: aiUsage.completionTokens || 0,
      totalTokens: aiUsage.totalTokens || 0
    }
  });
}

export async function createGenerationJob({
  userId,
  topic,
  articleType = "guide",
  audience = "software engineers",
  difficulty = "intermediate",
  tone = "technical",
  selectedDocumentIds = [],
  preferredProvider = "auto"
}) {
  const dedupeKey = sha256(
    `${userId}:${topic.trim().toLowerCase()}:${articleType}:${difficulty}:${tone}:${selectedDocumentIds.join(",")}`
  );

  // Deduplicate identical currently-running job for the same user
  const existingRunning = await GenerationJob.findOne({
    userId,
    dedupeKey,
    status: { $in: ["queued", "running"] }
  });
  if (existingRunning) {
    return { job: existingRunning, deduplicated: true };
  }

  const job = await GenerationJob.create({
    userId,
    topic: topic.trim(),
    articleType,
    audience,
    difficulty,
    tone,
    selectedDocumentIds,
    preferredProvider,
    status: "queued",
    currentStage: PIPELINE_STAGES[0].name,
    stages: PIPELINE_STAGES.map((s) => ({
      name: s.name,
      label: s.label,
      status: "pending"
    })),
    dedupeKey,
    intermediateState: {}
  });

  return { job, deduplicated: false };
}

export async function cancelGenerationJob(jobId, userId) {
  const job = await GenerationJob.findOne({ _id: jobId, userId });
  if (!job) return null;

  const controller = activeControllers.get(job._id.toString());
  if (controller) {
    controller.abort(new DOMException("Cancelled by user", "AbortError"));
  }

  if (["queued", "running"].includes(job.status)) {
    job.status = "cancelled";
    job.cancelledAt = new Date();
    const activeStage = job.stages.find((s) => s.status === "running");
    if (activeStage) {
      activeStage.status = "cancelled";
      activeStage.completedAt = new Date();
    }
    await emitJobEvent(job, {
      type: "job_cancelled",
      stage: job.currentStage,
      message: "Generation stopped by user. Partial content preserved."
    });
  }

  return job;
}

export async function executeGenerationPipeline(
  jobId,
  { startFromStage = null, autoSaveDraft = false } = {}
) {
  const disallowedStatuses = startFromStage ? ["running"] : ["running", "cancelled"];
  const job = await GenerationJob.findOneAndUpdate(
    { _id: jobId, status: { $nin: disallowedStatuses } },
    { $set: { status: "running", errorMessage: "" } },
    { new: true }
  );
  if (!job) {
    const existing = await GenerationJob.findById(jobId);
    if (!existing) throw new Error("Generation job not found");
    return existing;
  }

  const controller = new AbortController();
  activeControllers.set(job._id.toString(), controller);
  const { signal } = controller;

  const pipelineStarted = Date.now();

  const startIndex = startFromStage
    ? Math.max(
        0,
        PIPELINE_STAGES.findIndex((s) => s.name === startFromStage)
      )
    : 0;

  const state = { ...(job.intermediateState || {}) };
  const userId = job.userId.toString();

  async function runStage(stageName, agentName, fn) {
    if (signal.aborted) {
      throw new DOMException("Generation cancelled", "AbortError");
    }

    const stageObj = job.stages.find((s) => s.name === stageName);
    const attempt = (stageObj?.attempts || 0) + 1;
    const startedAt = new Date();

    job.currentStage = stageName;
    setStageState(job, stageName, {
      status: "running",
      startedAt,
      error: "",
      attempts: attempt
    });

    await emitJobEvent(job, {
      type: "stage_started",
      stage: stageName,
      message: stageObj?.label || stageName,
      data: { attempt }
    });

    try {
      const result = await fn();
      const completedAt = new Date();
      const durationMs = completedAt.getTime() - startedAt.getTime();

      setStageState(job, stageName, {
        status: "completed",
        completedAt,
        durationMs
      });

      if (result?.aiUsage) {
        accumulateUsage(job, stageName, result.aiUsage);
      }

      await recordAgentExecution({
        job,
        stageName,
        agentName,
        status: "completed",
        attempt,
        inputSummary: { topic: job.topic },
        outputData: result?.summary || null,
        aiUsage: result?.aiUsage || null,
        latencyMs: durationMs,
        startedAt,
        completedAt
      });

      job.intermediateState = state;
      job.markModified("intermediateState");
      await emitJobEvent(job, {
        type: "stage_completed",
        stage: stageName,
        message: `${stageObj?.label || stageName} completed`,
        data: { durationMs, ...(result?.eventData || {}) }
      });

      return result;
    } catch (err) {
      const completedAt = new Date();
      const durationMs = completedAt.getTime() - startedAt.getTime();
      const isCancelled = err?.name === "AbortError" || signal.aborted;

      setStageState(job, stageName, {
        status: isCancelled ? "cancelled" : "failed",
        completedAt,
        durationMs,
        error: err?.message || "Stage failed"
      });

      await recordAgentExecution({
        job,
        stageName,
        agentName,
        status: isCancelled ? "cancelled" : "failed",
        attempt,
        inputSummary: { topic: job.topic },
        outputData: null,
        aiUsage: null,
        latencyMs: durationMs,
        errorMessage: err?.message || "Stage failed",
        startedAt,
        completedAt
      });

      job.intermediateState = state;
      job.markModified("intermediateState");

      if (!isCancelled) {
        job.status = "failed";
        job.errorMessage = `${stageObj?.label || stageName} failed: ${err?.message}`;
        await emitJobEvent(job, {
          type: "stage_failed",
          stage: stageName,
          message: job.errorMessage,
          data: { stage: stageName, canRetry: true }
        });
      }
      throw err;
    }
  }

  try {
    // Stage 1: Understanding topic
    if (startIndex <= 0) {
      await runStage("understanding_topic", "ResearchAgent", async () => {
        const res = await runTopicUnderstanding({
          userId,
          jobId: job._id.toString(),
          topic: job.topic,
          difficulty: job.difficulty,
          preferredProvider: job.preferredProvider,
          spentBudgetUsd: job.estimatedCostUsd,
          signal
        });
        state.research = res.research;
        return {
          aiUsage: res.aiUsage,
          summary: res.research,
          eventData: {
            keyConcepts: res.research.keyConcepts,
            originalTopic: job.topic,
            correctedTopic: res.research.normalizedTopic,
            wasCorrected: Boolean(res.research.wasCorrected)
          }
        };
      });
    }

    const effectiveTopic = state.research?.normalizedTopic || job.topic;
    const wasCorrected = Boolean(state.research?.wasCorrected);

    // Build word-level typo replacements if topic was auto-corrected so misspelled terms never leak into text
    const topicReplacements = [];
    if (wasCorrected && job.topic && effectiveTopic) {
      const origWords = job.topic.trim().split(/\s+/);
      const corrWords = effectiveTopic.trim().split(/\s+/);
      if (origWords.length === corrWords.length) {
        for (let idx = 0; idx < origWords.length; idx += 1) {
          const ow = origWords[idx].replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, "");
          const cw = corrWords[idx].replace(/^[^a-zA-Z0-9]+|[^a-zA-Z0-9]+$/g, "");
          if (ow.length >= 5 && cw && ow.toLowerCase() !== cw.toLowerCase()) {
            topicReplacements.push({ from: ow, to: cw });
          }
        }
      } else if (job.topic.trim().length >= 5 && job.topic.trim().toLowerCase() !== effectiveTopic.trim().toLowerCase()) {
        topicReplacements.push({ from: job.topic.trim(), to: effectiveTopic.trim() });
      }
    }

    const sanitizeMisspelledTopic = (text) => {
      if (!text || topicReplacements.length === 0) return text;
      let out = text;
      for (const { from, to } of topicReplacements) {
        const escaped = from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        out = out.replace(new RegExp(`\\b${escaped}\\b`, "gi"), to);
      }
      return out;
    };

    // Stage 2: Retrieving reference materials (RAG)
    if (startIndex <= 1) {
      await runStage("retrieving_references", "RAGRetriever", async () => {
        const ragRes = await runKnowledgeRetrieval({
          userId,
          topic: effectiveTopic,
          research: state.research,
          selectedDocumentIds: (job.selectedDocumentIds || []).map((id) => id.toString())
        });
        state.retrievedChunks = ragRes.retrievedChunks;
        state.ragMeta = {
          searchMode: ragRes.searchMode,
          totalIndexedDocuments: ragRes.totalIndexedDocuments,
          limitations: ragRes.limitations
        };
        return {
          summary: state.ragMeta,
          eventData: {
            retrievedCount: ragRes.retrievedChunks.length,
            retrievedChunks: ragRes.retrievedChunks,
            searchMode: ragRes.searchMode,
            limitations: ragRes.limitations
          }
        };
      });
    }

    // Stage 3: Preparing article outline
    if (startIndex <= 2) {
      await runStage("preparing_outline", "PlanningAgent", async () => {
        const planRes = await runPlanningAgent({
          userId,
          jobId: job._id.toString(),
          topic: effectiveTopic,
          articleType: job.articleType,
          audience: job.audience,
          difficulty: job.difficulty,
          tone: job.tone,
          research: state.research,
          retrievedChunks: state.retrievedChunks || [],
          preferredProvider: job.preferredProvider,
          spentBudgetUsd: job.estimatedCostUsd,
          signal
        });
        state.outline = planRes.outline;
        if (wasCorrected) {
          state.outline.proposedTitle = sanitizeMisspelledTopic(state.outline.proposedTitle);
        }
        job.partialTitle = state.outline.proposedTitle;
        return {
          aiUsage: planRes.aiUsage,
          summary: planRes.outline,
          eventData: {
            title: planRes.outline.proposedTitle,
            sectionCount: planRes.outline.sections.length
          }
        };
      });
    }

    // Stage 4: Generating technical content (with real-time token streaming!)
    if (startIndex <= 3) {
      await runStage("generating_content", "WritingAgent", async () => {
        let streamedBuffer = "";
        let lastFlush = Date.now();

        const writeRes = await runWritingAgent({
          userId,
          jobId: job._id.toString(),
          topic: effectiveTopic,
          articleType: job.articleType,
          audience: job.audience,
          difficulty: job.difficulty,
          tone: job.tone,
          outline: state.outline,
          retrievedChunks: state.retrievedChunks || [],
          preferredProvider: job.preferredProvider,
          spentBudgetUsd: job.estimatedCostUsd,
          signal,
          onToken: (token) => {
            streamedBuffer += token;
            jobBus.emit(`job:${job._id.toString()}`, {
              type: "token",
              stage: "generating_content",
              data: { delta: token },
              timestamp: new Date()
            });
            // Periodically checkpoint partialContent in memory/object
            if (Date.now() - lastFlush > 1500) {
              job.partialContent = streamedBuffer;
              lastFlush = Date.now();
            }
          }
        });

        state.draftMarkdown = sanitizeMisspelledTopic(writeRes.draftMarkdown);
        job.partialTitle = sanitizeMisspelledTopic(writeRes.title);
        job.partialContent = state.draftMarkdown;

        return {
          aiUsage: writeRes.aiUsage,
          summary: { length: writeRes.draftMarkdown.length },
          eventData: {
            contentLength: writeRes.draftMarkdown.length,
            partialContent: writeRes.draftMarkdown
          }
        };
      });
    }

    // Stage 5: Verifying factual claims
    if (startIndex <= 4) {
      await runStage("verifying_claims", "VerificationAgent", async () => {
        const verRes = await runVerificationAgent({
          userId,
          jobId: job._id.toString(),
          draftMarkdown: state.draftMarkdown || job.partialContent,
          retrievedChunks: state.retrievedChunks || [],
          preferredProvider: job.preferredProvider,
          spentBudgetUsd: job.estimatedCostUsd,
          signal
        });
        state.verification = verRes.verification;
        return {
          aiUsage: verRes.aiUsage,
          summary: verRes.verification,
          eventData: {
            claimsAudited: verRes.verification.claims.length,
            invalidCitations: verRes.verification.invalidCitationNumbers.length
          }
        };
      });
    }

    // Stage 6: Validating code examples
    if (startIndex <= 5) {
      await runStage("validating_code", "CodeValidationAgent", async () => {
        const codeRes = await runCodeValidationAgent({
          userId,
          jobId: job._id.toString(),
          markdown: state.draftMarkdown || job.partialContent,
          preferredProvider: job.preferredProvider,
          spentBudgetUsd: job.estimatedCostUsd,
          signal
        });
        state.codeResults = codeRes.codeResults;
        return {
          aiUsage: codeRes.aiUsage,
          summary: { blocksChecked: codeRes.codeResults.length },
          eventData: {
            codeBlocksCount: codeRes.codeResults.length,
            passedCount: codeRes.codeResults.filter((c) => c.status === "execution_passed").length
          }
        };
      });
    }

    // Stage 7: Editing and formatting
    if (startIndex <= 6) {
      await runStage("editing_formatting", "EditorAgent", async () => {
        const editRes = await runEditorAgent({
          userId,
          jobId: job._id.toString(),
          title: job.partialTitle || state.outline?.proposedTitle || job.topic,
          draftMarkdown: state.draftMarkdown || job.partialContent,
          retrievedChunks: state.retrievedChunks || [],
          invalidCitationNumbers: state.verification?.invalidCitationNumbers || [],
          preferredProvider: job.preferredProvider,
          spentBudgetUsd: job.estimatedCostUsd,
          signal
        });
        state.finalMarkdown = sanitizeMisspelledTopic(editRes.finalMarkdown);
        job.partialContent = state.finalMarkdown;
        return {
          aiUsage: editRes.aiUsage,
          summary: { finalLength: editRes.finalMarkdown.length },
          eventData: { finalLength: editRes.finalMarkdown.length }
        };
      });
    }

    // Stage 8: Finalizing article
    await runStage("finalizing_article", "Finalizer", async () => {
      const retrievedChunks = state.retrievedChunks || [];
      const verification = state.verification || { claims: [], limitations: [] };
      const codeResults = state.codeResults || [];
      const finalTitle = sanitizeMisspelledTopic(
        job.partialTitle || state.outline?.proposedTitle || `Guide to ${effectiveTopic}`
      );
      const finalContent = sanitizeMisspelledTopic(
        state.finalMarkdown || state.draftMarkdown || job.partialContent
      );

      await Promise.all([
        Citation.deleteMany({ jobId: job._id }),
        CodeValidationResult.deleteMany({ jobId: job._id })
      ]);

      let savedCitations = [];
      if (retrievedChunks.length > 0) {
        savedCitations = await Citation.insertMany(
          retrievedChunks.map((c) => ({
            jobId: job._id,
            userId: job.userId,
            citationNumber: c.citationNumber,
            documentId: c.documentId,
            documentName: c.documentName,
            chunkId: c.chunkId,
            pageNumber: c.pageNumber,
            sourceUrl: c.sourceUrl,
            excerpt: c.excerpt,
            similarityScore: c.similarityScore,
            verificationStatus: "verified"
          }))
        );
      }

      let savedCodeResults = [];
      if (codeResults.length > 0) {
        savedCodeResults = await CodeValidationResult.insertMany(
          codeResults.map((cr) => ({
            jobId: job._id,
            userId: job.userId,
            blockIndex: cr.blockIndex,
            language: cr.language,
            code: cr.code,
            status: cr.status,
            syntaxValid: cr.syntaxValid,
            stdout: cr.stdout,
            stderr: cr.stderr,
            exitCode: cr.exitCode,
            durationMs: cr.durationMs,
            errorMessage: cr.errorMessage,
            suggestedFix: cr.suggestedFix || "",
            disclaimer: cr.disclaimer
          }))
        );
      }

      const providersUsed = Array.from(
        new Set(job.stages.map((s) => s.provider).filter(Boolean))
      );

      const claims = verification.claims || [];
      const verificationSummary = {
        totalClaims: claims.length,
        supportedClaims: claims.filter((c) => c.status === "supported").length,
        unsupportedClaims: claims.filter((c) => c.status === "unsupported").length,
        inconsistentClaims: claims.filter((c) => c.status === "inconsistent").length,
        hasSources: retrievedChunks.length > 0,
        limitations: [
          ...(state.ragMeta?.limitations || []),
          ...(verification.limitations || [])
        ],
        claims
      };

      state.verificationSummary = verificationSummary;

      if (autoSaveDraft) {
        const draft = await Draft.create({
          userId: job.userId,
          title: finalTitle,
          content: finalContent,
          topic: effectiveTopic,
          articleType: job.articleType,
          audience: job.audience,
          difficulty: job.difficulty,
          tone: job.tone,
          generationJobId: job._id,
          providersUsed,
          verificationSummary,
          currentVersion: 1
        });
        await ArticleVersion.create({
          articleId: draft._id,
          userId: job.userId,
          versionNumber: 1,
          title: draft.title,
          content: draft.content,
          summary: "Generated via multi-agent AI pipeline",
          authorType: "ai",
          checkpointName: "AI Generated v1"
        });
        await Promise.all([
          Citation.updateMany({ jobId: job._id }, { $set: { articleId: draft._id } }),
          CodeValidationResult.updateMany({ jobId: job._id }, { $set: { articleId: draft._id } })
        ]);
        job.resultDraftId = draft._id;
      }

      return {
        summary: {
          title: finalTitle,
          citationsCount: savedCitations.length,
          codeBlocksCount: savedCodeResults.length
        },
        eventData: {
          title: finalTitle,
          content: finalContent,
          citations: savedCitations,
          codeValidations: savedCodeResults,
          verificationSummary,
          providersUsed,
          resultDraftId: job.resultDraftId
        }
      };
    });

    job.status = "completed";
    job.totalDurationMs = Date.now() - pipelineStarted;
    await emitJobEvent(job, {
      type: "job_completed",
      stage: "finalizing_article",
      message: "Article generation completed",
      data: {
        jobId: job._id.toString(),
        title: job.partialTitle,
        originalTopic: job.topic,
        correctedTopic: effectiveTopic,
        wasCorrected: Boolean(state.research?.wasCorrected),
        content: state.finalMarkdown || job.partialContent,
        citations: state.retrievedChunks || [],
        codeValidations: state.codeResults || [],
        verificationSummary: state.verificationSummary || {},
        providersUsed: Array.from(new Set(job.stages.map((s) => s.provider).filter(Boolean))),
        totalDurationMs: job.totalDurationMs,
        totalTokens: job.totalTokens,
        estimatedCostUsd: job.estimatedCostUsd,
        resultDraftId: job.resultDraftId
      }
    });

    return job;
  } catch (err) {
    if (err?.name === "AbortError" || signal.aborted) {
      if (job.status !== "cancelled") {
        job.status = "cancelled";
        job.cancelledAt = new Date();
        await job.save();
      }
    } else {
      logger.error({ jobId: job._id.toString(), err: err.message }, "Generation pipeline failed");
    }
    return job;
  } finally {
    activeControllers.delete(job._id.toString());
  }
}
