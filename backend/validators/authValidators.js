import { z } from "zod";

export const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: z.string().trim().email("Valid email is required").toLowerCase(),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password too long")
    .regex(/[A-Za-z]/, "Password must contain at least one letter")
    .regex(/[0-9]/, "Password must contain at least one number")
});

export const loginSchema = z.object({
  email: z.string().trim().email("Valid email is required").toLowerCase(),
  password: z.string().min(1, "Password is required").max(128, "Password too long")
});

export const preferencesSchema = z.object({
  theme: z.enum(["dark", "light"]).optional(),
  defaultTone: z.enum(["technical", "conversational", "academic", "concise", "tutorial"]).optional(),
  defaultDifficulty: z.enum(["beginner", "intermediate", "advanced"]).optional()
});
