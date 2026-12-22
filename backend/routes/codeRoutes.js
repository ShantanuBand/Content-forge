import express from "express";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { aiRateLimiter } from "../middleware/rateLimiters.js";
import {
  validateCode,
  validateMarkdownBlocks,
  suggestCodeFix,
  validateCodeSchema,
  validateMarkdownSchema,
  suggestFixSchema
} from "../controllers/codeController.js";

const router = express.Router();

router.use(requireAuth);

router.post("/validate", aiRateLimiter, validate(validateCodeSchema), validateCode);
router.post("/validate-markdown", aiRateLimiter, validate(validateMarkdownSchema), validateMarkdownBlocks);
router.post("/suggest-fix", aiRateLimiter, validate(suggestFixSchema), suggestCodeFix);

export default router;
