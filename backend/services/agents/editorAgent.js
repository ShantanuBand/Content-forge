import { routeAICall } from "../ai/providerRouter.js";

export async function runEditorAgent({
  userId,
  jobId,
  title,
  draftMarkdown,
  retrievedChunks = [],
  invalidCitationNumbers = [],
  preferredProvider,
  spentBudgetUsd,
  onToken,
  signal
}) {
  // Strip any leftover bracketed citation numbers like [1] and trailing References sections
  let cleanedInput = (draftMarkdown || "")
    .replace(/\s*\[\d+\]/g, "")
    .replace(/\n+##\s+References[\s\S]*$/i, "")
    .trim();

  const systemPrompt = `You are a Principal Technical Editor.
Polish the provided Markdown article for clarity, grammar, flow, and consistency.
STRICT RULES:
1. Preserve all technical insights synthesized from the user's uploaded documents and AI explanations.
2. Preserve ALL fenced code blocks accurately without altering their programming language.
3. Do NOT add bracketed citations like [1], [2] and do NOT include a References or Bibliography section.
4. Remove unnecessary repetition and improve readability.
5. Return ONLY the final polished Markdown article body.`;

  const userPrompt = `Article Title: ${title}\n\nDraft Markdown:\n${cleanedInput}`;

  const aiRes = await routeAICall({
    userId,
    jobId,
    stageName: "editing_formatting",
    taskType: "editing",
    preferredProvider,
    systemPrompt,
    userPrompt,
    temperature: 0.25,
    maxTokens: 3400,
    spentBudgetUsd,
    onToken,
    signal,
    fallbackGenerator: () => cleanedInput
  });

  const finalMarkdown = (aiRes.text.trim() || cleanedInput)
    .replace(/\n+##\s+References[\s\S]*$/i, "")
    .trim();

  return {
    finalMarkdown,
    aiUsage: aiRes
  };
}
