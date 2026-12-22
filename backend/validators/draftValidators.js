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
  providersUsed: z.array(z.string()).optional(),
  verificationSummary: z.any().optional()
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
