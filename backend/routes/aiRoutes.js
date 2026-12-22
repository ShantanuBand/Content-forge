import express from "express";
import {
  generateAIContent,
  runContextualAction,
  legacyGenerateSchema,
  contextualActionSchema
} from "../controllers/aiController.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { aiRateLimiter } from "../middleware/rateLimiters.js";

const router = express.Router();

router.use(requireAuth);

router.post("/generate", aiRateLimiter, validate(legacyGenerateSchema), generateAIContent);
router.post("/contextual", aiRateLimiter, validate(contextualActionSchema), runContextualAction);

export default router;
