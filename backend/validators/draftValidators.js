import { z } from "zod";

export const createDraftSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(300),
  content: z.string().trim().min(1, "Content is required").max(500000),
  topic: z.string().trim().max(300).optional(),
  articleType: z
    .enum(["tutorial", "deep-dive", "architecture", "guide", "reference", "overview"])
    .optional(),
  audience: z.string().trim().max(120).optional(),
  difficulty: z.enum(["beginner", "intermediate", "advanced"]).optional(),
  tone: z.enum(["technical", "conversational", "academic", "concise", "tutorial"]).optional(),
  visibility: z.enum(["private", "public"]).optional(),
  generationJobId: z.string().optional(),
  providersUsed: z.array(z.string().max(40)).max(10).optional(),
  verificationSummary: z
    .object({
      totalClaims: z.number().int().nonnegative().optional(),
      supportedClaims: z.number().int().nonnegative().optional(),
      unsupportedClaims: z.number().int().nonnegative().optional(),
      inconsistentClaims: z.number().int().nonnegative().optional(),
      hasSources: z.boolean().optional(),
      limitations: z.array(z.string().max(500)).max(30).optional(),
      claims: z.array(z.record(z.string(), z.unknown())).max(50).optional()
    })
    .optional(),
  citations: z
    .array(
      z.object({
        citationNumber: z.number().int().positive().optional(),
        documentId: z.string().min(1),
        chunkId: z.string().min(1)
      })
    )
    .max(30)
    .optional()
});

export const checkpointSchema = z.object({
  checkpointName: z.string().trim().min(1, "Checkpoint name is required").max(120),
  summary: z.string().trim().max(300).optional()
});

export const updateDraftSchema = z
  .object({
    title: z.string().trim().min(1, "Title cannot be empty").max(300).optional(),
    content: z.string().trim().min(1, "Content cannot be empty").max(500000).optional(),
    topic: z.string().trim().max(300).optional(),
    articleType: z
      .enum(["tutorial", "deep-dive", "architecture", "guide", "reference", "overview"])
      .optional(),
    audience: z.string().trim().max(120).optional(),
    difficulty: z.enum(["beginner", "intermediate", "advanced"]).optional(),
    tone: z.enum(["technical", "conversational", "academic", "concise", "tutorial"]).optional(),
    visibility: z.enum(["private", "public"]).optional(),
    checkpointName: z.string().trim().max(120).optional(),
    authorType: z.enum(["user", "ai", "system"]).optional(),
    summary: z.string().trim().max(300).optional()
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one field must be provided for update"
  });
