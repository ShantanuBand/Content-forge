import express from "express";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { aiRateLimiter } from "../middleware/rateLimiters.js";
import {
  startGeneration,
  startGenerationSchema,
  streamGenerationEvents,
  getGenerationJob,
  listGenerationJobs,
  cancelGeneration,
  retryStage
} from "../controllers/generationController.js";

const router = express.Router();

router.use(requireAuth);

router.get("/", listGenerationJobs);
router.post("/start", aiRateLimiter, validate(startGenerationSchema), startGeneration);
router.get("/:jobId", getGenerationJob);
router.get("/:jobId/stream", streamGenerationEvents);
router.post("/:jobId/cancel", cancelGeneration);
router.post("/:jobId/retry/:stageName", aiRateLimiter, retryStage);

export default router;
