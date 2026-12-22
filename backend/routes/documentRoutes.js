import express from "express";
import multer from "multer";
import { env } from "../config/env.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { ingestUrlSchema, searchDocsSchema } from "../validators/documentValidators.js";
import {
  uploadDocument,
  ingestUrlDocument,
  listDocuments,
  getDocumentById,
  deleteDocument,
  searchDocuments
} from "../controllers/documentController.js";

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.MAX_UPLOAD_SIZE_MB * 1024 * 1024,
    files: 1
  }
});

router.use(requireAuth);

router.get("/", listDocuments);
router.post("/upload", upload.single("file"), uploadDocument);
router.post("/url", validate(ingestUrlSchema), ingestUrlDocument);
router.post("/search", validate(searchDocsSchema), searchDocuments);
router.get("/:id", getDocumentById);
router.delete("/:id", deleteDocument);

export default router;
