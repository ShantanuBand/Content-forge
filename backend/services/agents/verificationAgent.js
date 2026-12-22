import { routeAICall } from "../ai/providerRouter.js";
import { VerificationOutputSchema, extractJsonFromLLM } from "./agentSchemas.js";

/**
 * Compares claims in generated Markdown against retrieved RAG chunks.
 * Never treats AI opinion as factual verification when primary sources are absent.
 */
export async function runVerificationAgent({
  userId,
  jobId,
  draftMarkdown,
  retrievedChunks = [],
  preferredProvider,
  spentBudgetUsd,
  signal
}) {
  // Detect all [N] citation markers used in the draft
  const usedCitations = new Set();
  const citationRegex = /\[(\d+)\]/g;
  let match;
  while ((match = citationRegex.exec(draftMarkdown)) !== null) {
    usedCitations.add(parseInt(match[1], 10));
  }

  const validNumbers = new Set(retrievedChunks.map((c) => c.citationNumber));
  const invalidCitationNumbers = [...usedCitations].filter((n) => !validNumbers.has(n));

  if (retrievedChunks.length === 0) {
    // Honest deterministic verification when no RAG sources exist
    const sentences = draftMarkdown
      .replace(/```[\s\S]*?```/g, "")
      .replace(/^#{1,6}\s+.*$/gm, "")
      .split(/(?<=[.!?])\s+/)
      .map((s) => s.replace(/[#*`]/g, "").replace(/\s+/g, " ").trim())
      .filter((s) => s.length > 30)
      .slice(0, 5);

    return {
      verification: {
        claims: sentences.map((claim) => ({
          claim: claim.slice(0, 220),
          status: "unsupported",
          citationNumbers: [],
          rationale: "No reference documents were provided in the Knowledge Base to verify this claim."
        })),
        invalidCitationNumbers,
        limitations: [
          "No reference sources were available for verification. All factual claims are unverified against primary documents."
        ],
        overallConfidenceNote:
          "Unverified against external documentation (no RAG sources attached)."
      },
      aiUsage: null
    };
  }

  const sourcesBlock = retrievedChunks
    .map(
      (c) =>
        `[${c.citationNumber}] ${c.documentName} (page ${c.pageNumber ?? "N/A"}):\n${c.excerpt}`
    )
    .join("\n\n");

  const systemPrompt = `You are a strict Technical Fact-Verification Agent.
Compare claims in the article ONLY against the provided retrieved sources.
Do NOT assume something is true just because the article sounds confident.
Respond ONLY with valid JSON matching:
{
  "claims": [
    {
      "claim": "Specific factual claim from the article",
      "status": "supported" | "unsupported" | "inconsistent" | "outdated_risk",
      "citationNumbers": [1],
      "rationale": "Exact explanation referencing the source or noting absence of support"
    }
  ],
  "invalidCitationNumbers": [],
  "limitations": ["Any gaps or unverified areas"],
  "overallConfidenceNote": "Concise verification summary"
}`;

  const userPrompt = `Retrieved Sources:\n${sourcesBlock}\n\nArticle Draft:\n${draftMarkdown.slice(0, 6500)}\n\nAudit 4 to 8 key technical claims and verify citation mappings.`;

  const aiRes = await routeAICall({
    userId,
    jobId,
    stageName: "verifying_claims",
    taskType: "verification",
    preferredProvider,
    systemPrompt,
    userPrompt,
    temperature: 0.1,
    maxTokens: 1400,
    spentBudgetUsd,
    signal,
    fallbackGenerator: () => {
      const stripStop = new Set(["about", "which", "where", "there", "their", "these", "those", "would", "could"]);
      const articleTextLower = draftMarkdown.toLowerCase();
      return JSON.stringify({
        claims: retrievedChunks.slice(0, 3).map((c) => {
          const excerptTerms = Array.from(
            new Set(
              (c.excerpt || "")
                .toLowerCase()
                .split(/\W+/)
                .filter((t) => t.length >= 5 && !stripStop.has(t))
            )
          ).slice(0, 12);
          const overlapCount = excerptTerms.filter((t) => articleTextLower.includes(t)).length;
          const isGrounded = overlapCount >= 2;
          return {
            claim: `Content grounded in ${c.documentName}`,
            status: isGrounded ? "supported" : "unsupported",
            citationNumbers: [c.citationNumber],
            rationale: isGrounded
              ? `Verified ${overlapCount} key term overlaps between article and source excerpt.`
              : "Insufficient lexical alignment between article text and retrieved excerpt."
          };
        }),
        invalidCitationNumbers,
        limitations: ["Automated AI claim verification fell back to lexical alignment check."],
        overallConfidenceNote: "Verified via deterministic passage-alignment fallback."
      });
    }
  });

  let parsed;
  try {
    const raw = extractJsonFromLLM(aiRes.text);
    parsed = VerificationOutputSchema.parse(raw);
    parsed.invalidCitationNumbers = Array.from(
      new Set([...(parsed.invalidCitationNumbers || []), ...invalidCitationNumbers])
    );
  } catch {
    parsed = VerificationOutputSchema.parse({
      claims: [],
      invalidCitationNumbers,
      limitations: ["Verification output could not be parsed cleanly; review citations manually."],
      overallConfidenceNote: "Manual verification recommended."
    });
  }

  return { verification: parsed, aiUsage: aiRes };
}
