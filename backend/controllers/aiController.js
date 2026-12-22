import { z } from "zod";
import {
  createGenerationJob,
  executeGenerationPipeline
} from "../services/agents/orchestrator.js";
import { routeAICall } from "../services/ai/providerRouter.js";

export const legacyGenerateSchema = z.object({
  topic: z.string().trim().min(1, "Topic is required").max(400),
  articleType: z
    .enum(["tutorial", "deep-dive", "architecture", "guide", "reference", "overview"])
    .optional(),
  audience: z.string().trim().max(120).optional(),
  difficulty: z.enum(["beginner", "intermediate", "advanced"]).optional(),
  tone: z.enum(["technical", "conversational", "academic", "concise", "tutorial"]).optional(),
  selectedDocumentIds: z.array(z.string()).optional(),
  preferredProvider: z.enum(["auto", "groq", "gemini", "openai"]).optional()
});

export const contextualActionSchema = z.object({
  action: z.enum([
    "rewrite",
    "simplify",
    "expand",
    "summarize",
    "improve_grammar",
    "generate_examples",
    "explain_code",
    "change_tone",
    "adjust_difficulty"
  ]),
  selectedText: z.string().trim().min(1, "Selected text is required").max(25000),
  surroundingContext: z.string().max(10000).optional(),
  targetTone: z.string().max(60).optional(),
  targetDifficulty: z.string().max(60).optional(),
  preferredProvider: z.enum(["auto", "groq", "gemini", "openai"]).optional()
});

/**
 * Backward-compatible synchronous /api/ai/generate endpoint powered by the new multi-agent pipeline.
 */
export const generateAIContent = async (req, res, next) => {
  try {
    const {
      topic,
      articleType = "guide",
      audience = "software engineers",
      difficulty = "intermediate",
      tone = "technical",
      selectedDocumentIds = [],
      preferredProvider = "auto"
    } = req.body;

    const { job } = await createGenerationJob({
      userId: req.user.id,
      topic,
      articleType,
      audience,
      difficulty,
      tone,
      selectedDocumentIds,
      preferredProvider
    });

    const completedJob = await executeGenerationPipeline(job._id.toString(), {
      autoSaveDraft: false
    });

    const state = completedJob.intermediateState || {};
    const providersUsed = Array.from(
      new Set((completedJob.stages || []).map((s) => s.provider).filter(Boolean))
    );

    res.status(200).json({
      success: true,
      jobId: completedJob._id.toString(),
      title: completedJob.partialTitle || state.outline?.proposedTitle || `Guide to ${topic}`,
      content: state.finalMarkdown || completedJob.partialContent || "",
      provider: providersUsed.join(", ") || "fallback",
      citations: state.retrievedChunks || [],
      codeValidations: state.codeResults || [],
      verificationSummary: state.verificationSummary || {},
      totalTokens: completedJob.totalTokens,
      estimatedCostUsd: completedJob.estimatedCostUsd
    });
  } catch (err) {
    next(err);
  }
};

const ACTION_INSTRUCTIONS = {
  rewrite: "Rewrite the selected technical text for maximum clarity and precision while preserving factual meaning.",
  simplify: "Simplify the explanation so it is easy to grasp without sacrificing technical accuracy.",
  expand: "Expand the selected text with deeper technical explanation, edge cases, and practical context.",
  summarize: "Summarize the selected text concisely into key technical takeaways.",
  improve_grammar: "Fix grammar, spelling, punctuation, and sentence flow without changing technical meaning.",
  generate_examples: "Generate clear, practical code or usage examples illustrating the selected concept.",
  explain_code: "Explain what the selected code snippet does step by step, including complexity and edge cases.",
  change_tone: "Rewrite the selected text in the requested tone while preserving technical details.",
  adjust_difficulty: "Adapt the technical depth of the selected text to the requested difficulty level."
};

export const runContextualAction = async (req, res, next) => {
  try {
    const {
      action,
      selectedText,
      surroundingContext = "",
      targetTone = "technical",
      targetDifficulty = "intermediate",
      preferredProvider = "auto"
    } = req.body;

    const instruction = ACTION_INSTRUCTIONS[action];
    const extraConstraint =
      action === "change_tone"
        ? `Target Tone: ${targetTone}`
        : action === "adjust_difficulty"
          ? `Target Difficulty: ${targetDifficulty}`
          : "";

    const aiRes = await routeAICall({
      userId: req.user.id,
      stageName: `editor_${action}`,
      taskType: action === "explain_code" || action === "generate_examples" ? "coding" : "editing",
      preferredProvider,
      systemPrompt:
        "You are an expert technical editor inside ContentForge. Return ONLY the replacement Markdown text for the selection (no preamble or conversational filler).",
      userPrompt: `Instruction: ${instruction}\n${extraConstraint}\n\nSelected Text:\n${selectedText}\n\n${surroundingContext ? `Surrounding Context:\n${surroundingContext.slice(0, 1500)}` : ""}`,
      temperature: 0.35,
      maxTokens: 1600,
      fallbackGenerator: () => selectedText
    });

    res.status(200).json({
      success: true,
      action,
      originalText: selectedText,
      suggestedText: aiRes.text.trim(),
      provider: aiRes.provider,
      model: aiRes.model,
      isFallback: aiRes.isFallback
    });
  } catch (err) {
    next(err);
  }
};
