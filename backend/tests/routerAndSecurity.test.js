import { describe, it, expect, beforeEach } from "vitest";
import {
  classifyError,
  routeAICall,
  getProviderHealthSnapshot,
  resetProviderHealthForTests
} from "../services/ai/providerRouter.js";
import { extractCodeBlocks } from "../services/code/codeValidator.js";
import { runTopicUnderstanding, autoCorrectTopicFallback } from "../services/agents/researchAgent.js";
import { env } from "../config/env.js";

describe("Intelligent AI Provider Router & Code Extractor", () => {
  beforeEach(() => {
    resetProviderHealthForTests();
    env.GROQ_API_KEY = "";
    env.GEMINI_KEY = "";
    env.OPENAI_API_KEY = "";
  });

  it("classifies HTTP and network errors accurately", () => {
    expect(classifyError({ status: 401, message: "Unauthorized" })).toBe("auth");
    expect(classifyError({ status: 404, message: "model_not_found" })).toBe("model_not_found");
    expect(classifyError({ status: 429, message: "Rate limit exceeded" })).toBe("rate_limit");
    expect(classifyError({ code: "ETIMEDOUT", message: "Request timeout" })).toBe("timeout");
    expect(classifyError({ status: 503, message: "Service unavailable" })).toBe("server");
  });

  it("enforces generation budget cap before invoking providers", async () => {
    await expect(
      routeAICall({
        systemPrompt: "sys",
        userPrompt: "usr",
        spentBudgetUsd: 1.0,
        budgetLimitUsd: 0.5
      })
    ).rejects.toThrow(/budget exceeded/i);
  });

  it("uses explicit fallback when all providers are unavailable and reports health snapshot", async () => {
    const res = await routeAICall({
      systemPrompt: "sys",
      userPrompt: "usr",
      fallbackGenerator: () => "Explicit fallback article"
    });
    expect(res.isFallback).toBe(true);
    expect(res.provider).toBe("fallback");
    expect(res.text).toBe("Explicit fallback article");

    const health = getProviderHealthSnapshot();
    expect(health.groq.circuitState).toBe("closed");
    expect(health.gemini.configured).toBe(false);
  });

  it("extracts multiple fenced code blocks with accurate language tags", () => {
    const md = [
      "# Title",
      "```python",
      "print(1)",
      "```",
      "Some prose",
      "```typescript",
      "const x: number = 1;",
      "```"
    ].join("\n");
    const blocks = extractCodeBlocks(md);
    expect(blocks.length).toBe(2);
    expect(blocks[0].language).toBe("python");
    expect(blocks[1].language).toBe("typescript");
  });

  it("auto-corrects misspelled technical topics like kubernets -> Kubernetes", async () => {
    const res = await runTopicUnderstanding({
      userId: "000000000000000000000001",
      jobId: "000000000000000000000002",
      topic: "kubernets",
      difficulty: "intermediate",
      preferredProvider: "auto",
      spentBudgetUsd: 0
    });
    expect(res.research.normalizedTopic).toBe("Kubernetes");
    expect(res.research.wasCorrected).toBe(true);
  });

  it("fuzzy-corrects typos like kebernest -> Kubernetes without false positives", async () => {
    const kRes = await runTopicUnderstanding({
      userId: "000000000000000000000001",
      jobId: "000000000000000000000002",
      topic: "kebernest",
      difficulty: "intermediate",
      preferredProvider: "auto",
      spentBudgetUsd: 0
    });
    expect(kRes.research.normalizedTopic).toBe("Kubernetes");
    expect(kRes.research.wasCorrected).toBe(true);

    expect(autoCorrectTopicFallback("kuberntess")).toEqual(
      expect.objectContaining({ correctedTopic: "Kubernetes", wasCorrected: true })
    );
    expect(autoCorrectTopicFallback("Kubernetes")).toEqual(
      expect.objectContaining({ correctedTopic: "Kubernetes", wasCorrected: false })
    );
    expect(autoCorrectTopicFallback("Testing")).toEqual(
      expect.objectContaining({ correctedTopic: "Testing", wasCorrected: false })
    );
  });
});
