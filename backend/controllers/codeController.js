import mongoose from "mongoose";
import { z } from "zod";
import { validateCodeSnippet, validateMarkdownCodeBlocks } from "../services/code/codeValidator.js";
import { routeAICall } from "../services/ai/providerRouter.js";
import CodeValidationResult from "../models/CodeValidationResult.js";
import { AppError } from "../middleware/errorHandler.js";

export const validateCodeSchema = z.object({
  code: z.string().min(1, "Code is required").max(50000),
  language: z.string().min(1).max(40),
  blockIndex: z.number().int().nonnegative().optional(),
  validationId: z.string().optional()
});

export const validateMarkdownSchema = z.object({
  markdown: z.string().min(1, "Markdown content is required").max(200000)
});

export const suggestFixSchema = z.object({
  code: z.string().min(1).max(50000),
  language: z.string().min(1).max(40),
  errorMessage: z.string().max(5000).optional()
});

export const validateCode = async (req, res, next) => {
  try {
    const { code, language, blockIndex = 0, validationId } = req.body;
    const result = await validateCodeSnippet({ code, language, blockIndex });

    if (validationId) {
      if (!mongoose.Types.ObjectId.isValid(validationId)) {
        return next(new AppError("Invalid validationId format", 400, "INVALID_ID"));
      }
      if (mongoose.connection.readyState !== 1) {
        return next(new AppError("Database service is currently unavailable", 503, "DATABASE_UNAVAILABLE"));
      }
      const existing = await CodeValidationResult.findById(validationId);
      if (!existing) {
        return next(new AppError("Validation record not found", 404, "NOT_FOUND"));
      }
      if (existing.userId.toString() !== req.user.id) {
        return next(new AppError("Forbidden", 403, "FORBIDDEN"));
      }
      Object.assign(existing, {
        code: result.code,
        language: result.language,
        status: result.status,
        syntaxValid: result.syntaxValid,
        stdout: result.stdout,
        stderr: result.stderr,
        exitCode: result.exitCode,
        durationMs: result.durationMs,
        errorMessage: result.errorMessage,
        validatedAt: new Date()
      });
      await existing.save();
    }

    res.status(200).json({ success: true, result });
  } catch (err) {
    next(err);
  }
};

export const validateMarkdownBlocks = async (req, res, next) => {
  try {
    const { markdown } = req.body;
    if (!markdown || typeof markdown !== "string") {
      return next(new AppError("Markdown content is required", 400, "VALIDATION_ERROR"));
    }
    const results = await validateMarkdownCodeBlocks(markdown);
    res.status(200).json({ success: true, results });
  } catch (err) {
    next(err);
  }
};

export const suggestCodeFix = async (req, res, next) => {
  try {
    const { code, language, errorMessage = "" } = req.body;
    const aiRes = await routeAICall({
      userId: req.user.id,
      stageName: "code_fix_suggestion",
      taskType: "coding",
      systemPrompt:
        "You are a senior software engineer. Fix the provided code snippet so it is valid, self-contained, and safe. Return ONLY the corrected code without markdown code fences or prose.",
      userPrompt: `Language: ${language}\nError: ${errorMessage}\n\nCode:\n${code}`,
      temperature: 0.2,
      maxTokens: 1200,
      fallbackGenerator: () => code
    });

    const cleaned = aiRes.text
      .replace(/^```[a-zA-Z0-9_+-]*\r?\n/, "")
      .replace(/\r?\n```$/, "")
      .trim();

    res.status(200).json({
      success: true,
      suggestedCode: cleaned,
      provider: aiRes.provider,
      model: aiRes.model,
      note: "Suggested fix has not been executed yet. Revalidate to verify."
    });
  } catch (err) {
    next(err);
  }
};
