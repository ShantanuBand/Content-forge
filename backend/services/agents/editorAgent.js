import { routeAICall } from "../ai/providerRouter.js";

/**
 * Strips stray unverified citation markers like [1] in prose ONLY — never touches code blocks
 * or inline code (so array indexing like arr[0] is always preserved intact).
 */
function stripProseCitationsSafely(markdown = "") {
  const codePlaceholders = [];
  const masked = markdown.replace(/(```[\s\S]*?```|`[^`\n]+`)/g, (match) => {
    const token = `__CF_CODE_BLOCK_${codePlaceholders.length}__`;
    codePlaceholders.push(match);
    return token;
  });

  const cleaned = masked
    .replace(/\s*\[\d+\]/g, "")
    .replace(/\n+##\s+References[\s\S]*$/i, "")
    .trim();

  return cleaned.replace(/__CF_CODE_BLOCK_(\d+)__/g, (_m, idx) => codePlaceholders[Number(idx)] ?? "");
}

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
  // Preserve code blocks untouched while removing leftover stray citation markers from prose
  const cleanedInput = stripProseCitationsSafely(draftMarkdown || "");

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
