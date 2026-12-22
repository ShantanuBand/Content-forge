import express from "express";
import {
  getAllDrafts,
  getDraftById,
  createDraft,
  updateDraft,
  deleteDraft,
  updateVisibility,
  getArticleVersions,
  compareArticleVersions,
  createCheckpoint,
  restoreArticleVersion,
  claimLegacyDrafts
} from "../controllers/draftController.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { createDraftSchema, updateDraftSchema, checkpointSchema } from "../validators/draftValidators.js";

const router = express.Router();

router.use(requireAuth);

router.get("/", getAllDrafts);
router.post("/claim-legacy", claimLegacyDrafts);
router.get("/:id", getDraftById);
router.post("/", validate(createDraftSchema), createDraft);
router.put("/:id", validate(updateDraftSchema), updateDraft);
router.delete("/:id", deleteDraft);
router.patch("/:id/visibility", updateVisibility);

// Git-inspired version control
router.get("/:id/versions", getArticleVersions);
router.get("/:id/versions/compare", compareArticleVersions);
router.post("/:id/versions/checkpoint", validate(checkpointSchema), createCheckpoint);
router.post("/:id/versions/:versionNumber/restore", restoreArticleVersion);

export default router;
