import { z } from "zod";

export const ingestUrlSchema = z.object({
  url: z.string().trim().url("Valid URL is required").max(2048),
  title: z.string().trim().max(200).optional(),
  chunkSize: z.coerce.number().int().min(200).max(4000).optional(),
  chunkOverlap: z.coerce.number().int().min(0).max(1000).optional()
});

export const searchDocsSchema = z.object({
  query: z.string().trim().min(1, "Search query is required").max(500),
  documentIds: z.array(z.string()).optional(),
  topK: z.coerce.number().int().min(1).max(20).optional()
});
