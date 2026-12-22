import { validateMarkdownCodeBlocks, CODE_STATUS } from "../code/codeValidator.js";
import { routeAICall } from "../ai/providerRouter.js";

export async function runCodeValidationAgent({
  userId,
  jobId,
  markdown,
  preferredProvider,
  spentBudgetUsd,
  signal
}) {
  const results = await validateMarkdownCodeBlocks(markdown);
  let totalAiUsage = null;

  for (const res of results) {
    if (res.status === CODE_STATUS.EXECUTION_FAILED && !signal?.aborted) {
      try {
        const aiRes = await routeAICall({
          userId,
          jobId,
          stageName: "validating_code",
          taskType: "coding",
          preferredProvider,
          systemPrompt:
            "You are a debugging assistant. Suggest a concise, self-contained corrected version of the failing code snippet. Return ONLY the corrected code without markdown fences.",
          userPrompt: `Language: ${res.language}\nError: ${res.errorMessage}\n\nFailing Code:\n${res.code}`,
          temperature: 0.2,
          maxTokens: 900,
          spentBudgetUsd,
          signal
        });

        res.suggestedFix = aiRes.text
          .replace(/^```[a-zA-Z0-9_+-]*\r?\n/, "")
          .replace(/\r?\n```$/, "")
          .trim();
        if (!totalAiUsage) {
          totalAiUsage = { ...aiRes };
        } else {
          totalAiUsage.promptTokens = (totalAiUsage.promptTokens || 0) + (aiRes.promptTokens || 0);
          totalAiUsage.completionTokens = (totalAiUsage.completionTokens || 0) + (aiRes.completionTokens || 0);
          totalAiUsage.totalTokens = (totalAiUsage.totalTokens || 0) + (aiRes.totalTokens || 0);
          totalAiUsage.estimatedCostUsd = Number(
            ((totalAiUsage.estimatedCostUsd || 0) + (aiRes.estimatedCostUsd || 0)).toFixed(6)
          );
        }
      } catch {
        // Non-fatal if fix suggestion fails
      }
    }
  }

  return {
    codeResults: results,
    aiUsage: totalAiUsage
  };
}
