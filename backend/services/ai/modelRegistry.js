export const MODEL_REGISTRY = [
  {
    provider: "groq",
    model: "llama-3.3-70b-versatile",
    contextWindow: 128000,
    costPer1kPromptUsd: 0.00059,
    costPer1kCompletionUsd: 0.00079,
    strengths: ["reasoning", "coding", "writing", "verification"],
    priority: 1
  },
  {
    provider: "groq",
    model: "qwen/qwen3.8-27b",
    contextWindow: 32768,
    costPer1kPromptUsd: 0.0002,
    costPer1kCompletionUsd: 0.0004,
    strengths: ["reasoning", "coding", "writing", "editing"],
    priority: 2
  },
  {
    provider: "groq",
    model: "openai/gpt-oss-120b",
    contextWindow: 128000,
    costPer1kPromptUsd: 0.0003,
    costPer1kCompletionUsd: 0.0006,
    strengths: ["reasoning", "coding", "writing", "verification"],
    priority: 3
  },
  {
    provider: "groq",
    model: "openai/gpt-oss-20b",
    contextWindow: 128000,
    costPer1kPromptUsd: 0.0001,
    costPer1kCompletionUsd: 0.0002,
    strengths: ["planning", "editing", "fast"],
    priority: 4
  },
  {
    provider: "groq",
    model: "groq/compound",
    contextWindow: 32768,
    costPer1kPromptUsd: 0.0002,
    costPer1kCompletionUsd: 0.0004,
    strengths: ["research", "writing"],
    priority: 5
  },
  {
    provider: "groq",
    model: "llama-3.1-8b-instant",
    contextWindow: 128000,
    costPer1kPromptUsd: 0.00005,
    costPer1kCompletionUsd: 0.00008,
    strengths: ["fast", "planning", "editing"],
    priority: 6
  },
  {
    provider: "gemini",
    model: "gemini-2.0-flash",
    contextWindow: 1000000,
    costPer1kPromptUsd: 0.0001,
    costPer1kCompletionUsd: 0.0004,
    strengths: ["research", "writing", "long_context", "verification"],
    priority: 2
  },
  {
    provider: "gemini",
    model: "gemini-1.5-flash",
    contextWindow: 1000000,
    costPer1kPromptUsd: 0.000075,
    costPer1kCompletionUsd: 0.0003,
    strengths: ["fast", "editing", "long_context"],
    priority: 4
  },
  {
    provider: "openai",
    model: "gpt-4o-mini",
    contextWindow: 128000,
    costPer1kPromptUsd: 0.00015,
    costPer1kCompletionUsd: 0.0006,
    strengths: ["reasoning", "coding", "writing", "verification", "editing"],
    priority: 3
  }
];

export function estimateCostUsd(modelEntry, promptTokens = 0, completionTokens = 0) {
  if (!modelEntry) return 0;
  const pCost = (promptTokens / 1000) * (modelEntry.costPer1kPromptUsd || 0);
  const cCost = (completionTokens / 1000) * (modelEntry.costPer1kCompletionUsd || 0);
  return Number((pCost + cCost).toFixed(6));
}

export function estimateTokensFromText(text = "") {
  return Math.max(1, Math.ceil((text || "").length / 4));
}
