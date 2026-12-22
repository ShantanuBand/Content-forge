import express from "express";
import { requireAuth } from "../middleware/auth.js";
import { exportArticle } from "../controllers/exportController.js";

const router = express.Router();

router.use(requireAuth);
router.get("/:id", exportArticle);

export default router;
