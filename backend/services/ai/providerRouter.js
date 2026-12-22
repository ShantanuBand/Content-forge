import mongoose from "mongoose";
import Groq from "groq-sdk";
import { GoogleGenerativeAI } from "@google/generative-ai";
import OpenAI from "openai";
import { env } from "../../config/env.js";
import { logger } from "../../config/logger.js";
import ProviderUsage from "../../models/ProviderUsage.js";
import {
  MODEL_REGISTRY,
  estimateCostUsd,
  estimateTokensFromText
} from "./modelRegistry.js";

const CIRCUIT_FAILURE_THRESHOLD = 4;
const CIRCUIT_COOLDOWN_MS = 30000;

const providerHealth = {
  groq: {
    state: "closed",
    failures: 0,
    lastFailureAt: null,
    ewmaLatencyMs: 900,
    totalSuccess: 0,
    totalFailure: 0,
    unavailableModels: new Set()
  },
  gemini: {
    state: "closed",
    failures: 0,
    lastFailureAt: null,
    ewmaLatencyMs: 1200,
    totalSuccess: 0,
    totalFailure: 0,
    unavailableModels: new Set()
  },
  openai: {
    state: "closed",
    failures: 0,
    lastFailureAt: null,
    ewmaLatencyMs: 1100,
    totalSuccess: 0,
    totalFailure: 0,
    unavailableModels: new Set()
  }
};

export function isProviderConfigured(provider) {
  if (provider === "groq") {
    return Boolean(env.GROQ_API_KEY && env.GROQ_API_KEY.startsWith("gsk_") && env.GROQ_API_KEY !== "dummy_key");
  }
  if (provider === "gemini") {
    return Boolean(env.GEMINI_KEY && env.GEMINI_KEY.length > 10);
  }
  if (provider === "openai") {
    return Boolean(env.OPENAI_API_KEY && env.OPENAI_API_KEY.startsWith("sk-"));
  }
  return false;
}

function canUseCircuit(provider) {
  const h = providerHealth[provider];
  if (!h) return false;
  if (h.state === "closed") return true;
  if (h.state === "open") {
    if (Date.now() - (h.lastFailureAt || 0) >= CIRCUIT_COOLDOWN_MS) {
      h.state = "half_open";
      return true;
    }
    return false;
  }
  return true; // half_open allows probe
}

function recordProviderSuccess(provider, latencyMs) {
  const h = providerHealth[provider];
  if (!h) return;
  h.state = "closed";
  h.failures = 0;
  h.totalSuccess += 1;
  h.ewmaLatencyMs = Math.round(0.7 * h.ewmaLatencyMs + 0.3 * latencyMs);
}

function recordProviderFailure(provider, errorType, model) {
  const h = providerHealth[provider];
  if (!h) return;
  if (errorType === "model_not_found" && model) {
    h.unavailableModels.add(model);
    return; // Do not trip whole provider circuit for a single decommissioned/unpermitted model
  }
  h.failures += 1;
  h.totalFailure += 1;
  h.lastFailureAt = Date.now();
  if (h.failures >= CIRCUIT_FAILURE_THRESHOLD) {
    h.state = "open";
  }
}

export function classifyError(err) {
  const status = err?.status || err?.response?.status || 0;
  const msg = String(err?.message || "").toLowerCase();

  if (err?.name === "AbortError" || msg.includes("aborted")) return "aborted";
  if (status === 401 || status === 403 || msg.includes("api key") || msg.includes("unauthorized")) return "auth";
  if (status === 404 || msg.includes("model_not_found") || msg.includes("decommissioned") || msg.includes("does not exist")) return "model_not_found";
  if (status === 429 || msg.includes("rate limit") || msg.includes("quota")) return "rate_limit";
  if (msg.includes("timeout") || err?.code === "ETIMEDOUT" || err?.code === "ECONNABORTED") return "timeout";
  if (status >= 500) return "server";
  return "network";
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(new DOMException("Aborted", "AbortError"));
    }
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      },
      { once: true }
    );
  });
}

async function withTimeoutAndAbort(promiseFactory, timeoutMs, externalSignal) {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

  const timer = setTimeout(() => controller.abort(new Error("AI request timed out")), timeoutMs);
  try {
    return await promiseFactory(controller.signal);
  } finally {
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

async function callGroq(model, { systemPrompt, userPrompt, temperature, maxTokens, onToken, signal }) {
  const groq = new Groq({ apiKey: env.GROQ_API_KEY });
  if (onToken) {
    const stream = await groq.chat.completions.create(
      {
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        temperature,
        max_tokens: maxTokens,
        stream: true
      },
      { signal }
    );

    let fullText = "";
    for await (const chunk of stream) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const delta = chunk.choices?.[0]?.delta?.content || "";
      if (delta) {
        fullText += delta;
        onToken(delta);
      }
    }
    const promptTokens = estimateTokensFromText(`${systemPrompt}\n${userPrompt}`);
    const completionTokens = estimateTokensFromText(fullText);
    return {
      text: fullText,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens
    };
  }

  const completion = await groq.chat.completions.create(
    {
      model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      temperature,
      max_tokens: maxTokens
    },
    { signal }
  );

  const text = completion?.choices?.[0]?.message?.content || "";
  const usage = completion?.usage || {};
  const promptTokens = usage.prompt_tokens || estimateTokensFromText(`${systemPrompt}\n${userPrompt}`);
  const completionTokens = usage.completion_tokens || estimateTokensFromText(text);
  return {
    text,
    promptTokens,
    completionTokens,
    totalTokens: usage.total_tokens || promptTokens + completionTokens
  };
}

async function callGemini(modelName, { systemPrompt, userPrompt, temperature, onToken, signal }) {
  const genAI = new GoogleGenerativeAI(env.GEMINI_KEY);
  const model = genAI.getGenerativeModel({
    model: modelName,
    generationConfig: { temperature }
  });
  const combinedPrompt = `${systemPrompt}\n\n${userPrompt}`;

  if (onToken) {
    const result = await model.generateContentStream(combinedPrompt);
    let fullText = "";
    for await (const chunk of result.stream) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const delta = chunk.text();
      if (delta) {
        fullText += delta;
        onToken(delta);
      }
    }
    const promptTokens = estimateTokensFromText(combinedPrompt);
    const completionTokens = estimateTokensFromText(fullText);
    return {
      text: fullText,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens
    };
  }

  const result = await model.generateContent(combinedPrompt);
  const text = result.response.text();
  const meta = result.response.usageMetadata || {};
  const promptTokens = meta.promptTokenCount || estimateTokensFromText(combinedPrompt);
  const completionTokens = meta.candidatesTokenCount || estimateTokensFromText(text);
  return {
    text,
    promptTokens,
    completionTokens,
    totalTokens: meta.totalTokenCount || promptTokens + completionTokens
  };
}

async function callOpenAI(model, { systemPrompt, userPrompt, temperature, maxTokens, onToken, signal }) {
  const openai = new OpenAI({ apiKey: env.OPENAI_API_KEY });
  if (onToken) {
    const stream = await openai.chat.completions.create(
      {
        model,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ],
        temperature,
        max_tokens: maxTokens,
        stream: true
      },
      { signal }
    );
    let fullText = "";
    for await (const chunk of stream) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const delta = chunk.choices?.[0]?.delta?.content || "";
      if (delta) {
        fullText += delta;
        onToken(delta);
      }
    }
    const promptTokens = estimateTokensFromText(`${systemPrompt}\n${userPrompt}`);
    const completionTokens = estimateTokensFromText(fullText);
    return {
      text: fullText,
      promptTokens,
      completionTokens,
      totalTokens: promptTokens + completionTokens
    };
  }

  const completion = await openai.chat.completions.create(
    {
      model,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ],
      temperature,
      max_tokens: maxTokens
    },
    { signal }
  );

  const text = completion?.choices?.[0]?.message?.content || "";
  const usage = completion?.usage || {};
  const promptTokens = usage.prompt_tokens || estimateTokensFromText(`${systemPrompt}\n${userPrompt}`);
  const completionTokens = usage.completion_tokens || estimateTokensFromText(text);
  return {
    text,
    promptTokens,
    completionTokens,
    totalTokens: usage.total_tokens || promptTokens + completionTokens
  };
}

/**
 * Scores and ranks candidate models based on task, context size, latency, cost, and circuit health.
 */
export function rankCandidateModels({
  taskType = "writing",
  preferredProvider = "auto",
  estimatedPromptTokens = 1000
}) {
  const candidates = MODEL_REGISTRY.filter((entry) => {
    if (!isProviderConfigured(entry.provider)) return false;
    if (!canUseCircuit(entry.provider)) return false;
    if (providerHealth[entry.provider]?.unavailableModels?.has(entry.model)) return false;
    if (entry.contextWindow < estimatedPromptTokens + 500) return false;
    if (preferredProvider && preferredProvider !== "auto" && entry.provider !== preferredProvider) {
      return false;
    }
    return true;
  });

  // If preferred provider filtered everything out (e.g. circuit open), allow fallback to any configured provider
  const pool =
    candidates.length > 0
      ? candidates
      : MODEL_REGISTRY.filter(
          (entry) =>
            isProviderConfigured(entry.provider) &&
            canUseCircuit(entry.provider) &&
            !providerHealth[entry.provider]?.unavailableModels?.has(entry.model)
        );

  return pool
    .map((entry) => {
      const h = providerHealth[entry.provider];
      const totalCalls = h.totalSuccess + h.totalFailure;
      const failRate = totalCalls > 0 ? h.totalFailure / totalCalls : 0;
      const strengthBonus = entry.strengths.includes(taskType) ? -3 : 0;
      const latencyPenalty = (h.ewmaLatencyMs || 1000) / 1000;
      const costPenalty = (entry.costPer1kCompletionUsd || 0) * 1000;
      const score = entry.priority + strengthBonus + failRate * 10 + latencyPenalty + costPenalty;
      return { entry, score };
    })
    .sort((a, b) => a.score - b.score)
    .map((x) => x.entry);
}

async function persistUsage(record) {
  if (mongoose.connection.readyState !== 1) return;
  try {
    await ProviderUsage.create(record);
  } catch (err) {
    logger.debug({ err: err.message }, "Failed to persist ProviderUsage metric");
  }
}

/**
 * Intelligent AI Routing entry point with backoff, circuit breaking, fallback, budget check, and telemetry.
 */
export async function routeAICall({
  userId = null,
  jobId = null,
  stageName = "general",
  taskType = "writing",
  preferredProvider = "auto",
  systemPrompt,
  userPrompt,
  temperature = 0.4,
  maxTokens = 2800,
  timeoutMs = 35000,
  maxRetriesPerModel = 1,
  spentBudgetUsd = 0,
  budgetLimitUsd = env.AI_GENERATION_BUDGET_USD,
  onToken = null,
  signal = null,
  fallbackGenerator = null
}) {
  if (budgetLimitUsd > 0 && spentBudgetUsd >= budgetLimitUsd) {
    throw new Error(`AI generation budget exceeded ($${spentBudgetUsd.toFixed(4)} >= $${budgetLimitUsd})`);
  }

  const estimatedPromptTokens = estimateTokensFromText(`${systemPrompt}\n${userPrompt}`);
  const rankedModels = rankCandidateModels({
    taskType,
    preferredProvider,
    estimatedPromptTokens
  });

  let attemptsCount = 0;

  for (const candidate of rankedModels) {
    for (let attempt = 0; attempt <= maxRetriesPerModel; attempt++) {
      if (signal?.aborted) {
        throw new DOMException("Generation aborted by user", "AbortError");
      }

      attemptsCount += 1;
      const started = Date.now();
      try {
        const res = await withTimeoutAndAbort(
          async (innerSignal) => {
            if (candidate.provider === "groq") {
              return callGroq(candidate.model, {
                systemPrompt,
                userPrompt,
                temperature,
                maxTokens,
                onToken,
                signal: innerSignal
              });
            }
            if (candidate.provider === "gemini") {
              return callGemini(candidate.model, {
                systemPrompt,
                userPrompt,
                temperature,
                onToken,
                signal: innerSignal
              });
            }
            return callOpenAI(candidate.model, {
              systemPrompt,
              userPrompt,
              temperature,
              maxTokens,
              onToken,
              signal: innerSignal
            });
          },
          timeoutMs,
          signal
        );

        if (!res.text || !res.text.trim()) {
          throw new Error("Provider returned empty response");
        }

        const latencyMs = Date.now() - started;
        const estimatedCostUsd = estimateCostUsd(
          candidate,
          res.promptTokens,
          res.completionTokens
        );

        recordProviderSuccess(candidate.provider, latencyMs);

        await persistUsage({
          userId,
          jobId,
          provider: candidate.provider,
          model: candidate.model,
          stageName,
          success: true,
          latencyMs,
          promptTokens: res.promptTokens,
          completionTokens: res.completionTokens,
          totalTokens: res.totalTokens,
          estimatedCostUsd,
          isFallback: attemptsCount > 1
        });

        return {
          text: res.text,
          provider: candidate.provider,
          model: candidate.model,
          latencyMs,
          promptTokens: res.promptTokens,
          completionTokens: res.completionTokens,
          totalTokens: res.totalTokens,
          estimatedCostUsd,
          isFallback: attemptsCount > 1
        };
      } catch (err) {
        const latencyMs = Date.now() - started;
        const errorType = classifyError(err);

        if (errorType === "aborted" && signal?.aborted) {
          throw err;
        }

        recordProviderFailure(candidate.provider, errorType, candidate.model);

        await persistUsage({
          userId,
          jobId,
          provider: candidate.provider,
          model: candidate.model,
          stageName,
          success: false,
          errorType,
          latencyMs,
          isFallback: attemptsCount > 1
        });

        logger.warn(
          {
            provider: candidate.provider,
            model: candidate.model,
            stageName,
            errorType,
            attempt
          },
          "AI provider attempt failed"
        );

        // Non-retriable errors immediately switch to next candidate model
        if (["auth", "model_not_found"].includes(errorType)) {
          break;
        }

        // Exponential backoff with jitter before retrying transient errors
        if (attempt < maxRetriesPerModel) {
          const base = 400 * Math.pow(2, attempt);
          const jitter = Math.floor(Math.random() * 250);
          await sleep(base + jitter, signal);
        }
      }
    }
  }

  // All providers failed or none configured
  if (typeof fallbackGenerator === "function") {
    const fallbackText = fallbackGenerator();
    await persistUsage({
      userId,
      jobId,
      provider: "fallback",
      model: "template-fallback",
      stageName,
      success: true,
      latencyMs: 1,
      promptTokens: 0,
      completionTokens: estimateTokensFromText(fallbackText),
      totalTokens: estimateTokensFromText(fallbackText),
      estimatedCostUsd: 0,
      isFallback: true
    });

    return {
      text: fallbackText,
      provider: "fallback",
      model: "template-fallback",
      latencyMs: 1,
      promptTokens: 0,
      completionTokens: estimateTokensFromText(fallbackText),
      totalTokens: estimateTokensFromText(fallbackText),
      estimatedCostUsd: 0,
      isFallback: true
    };
  }

  throw new Error("All configured AI providers failed or are currently unavailable");
}

export function getProviderHealthSnapshot() {
  const snapshot = {};
  for (const [name, h] of Object.entries(providerHealth)) {
    snapshot[name] = {
      configured: isProviderConfigured(name),
      circuitState: h.state,
      consecutiveFailures: h.failures,
      ewmaLatencyMs: h.ewmaLatencyMs,
      totalSuccess: h.totalSuccess,
      totalFailure: h.totalFailure
    };
  }
  return snapshot;
}

export function resetProviderHealthForTests() {
  for (const h of Object.values(providerHealth)) {
    h.state = "closed";
    h.failures = 0;
    h.lastFailureAt = null;
    h.totalSuccess = 0;
    h.totalFailure = 0;
    h.unavailableModels.clear();
  }
}
