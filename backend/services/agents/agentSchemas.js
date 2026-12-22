import { z } from "zod";

export const ResearchOutputSchema = z.object({
  normalizedTopic: z.string().min(1),
  wasCorrected: z.boolean().default(false),
  domain: z.string().default("Software Engineering"),
  keyConcepts: z.array(z.string()).min(1).max(15),
  missingInformation: z.array(z.string()).default([]),
  searchQueries: z.array(z.string()).default([]),
  sourceSummary: z.string().default("")
});

export const OutlineSectionSchema = z.object({
  heading: z.string().min(1),
  subheadings: z.array(z.string()).default([]),
  keyPoints: z.array(z.string()).default([]),
  requiresCodeExample: z.boolean().default(false),
  codeLanguage: z.string().default("")
});

export const PlanningOutputSchema = z.object({
  proposedTitle: z.string().min(1),
  technicalDepth: z.string().default("intermediate"),
  targetLanguage: z.string().default(""),
  sections: z.array(OutlineSectionSchema).min(2).max(12)
});

export const VerificationClaimSchema = z.object({
  claim: z.string().min(1),
  status: z.enum(["supported", "unsupported", "inconsistent", "outdated_risk"]),
  citationNumbers: z.array(z.number().int().positive()).default([]),
  rationale: z.string().default("")
});

export const VerificationOutputSchema = z.object({
  claims: z.array(VerificationClaimSchema).default([]),
  invalidCitationNumbers: z.array(z.number().int()).default([]),
  limitations: z.array(z.string()).default([]),
  overallConfidenceNote: z.string().default("")
});

/**
 * Extracts and parses a JSON object from an LLM response (handles ```json fences or raw JSON).
 */
export function extractJsonFromLLM(rawText = "") {
  const trimmed = rawText.trim();
  const fencedMatch = /```(?:json)?\s*\r?\n([\s\S]*?)```/i.exec(trimmed);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error("No JSON object found in agent output");
  }

  const jsonStr = candidate.slice(firstBrace, lastBrace + 1);
  return JSON.parse(jsonStr);
}
