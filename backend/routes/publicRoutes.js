import express from "express";
import Draft from "../models/Draft.js";
import Citation from "../models/Citation.js";
import CodeValidationResult from "../models/CodeValidationResult.js";
import { AppError } from "../middleware/errorHandler.js";

const router = express.Router();

/**
 * Public read-only endpoint for shared articles.
 * Never exposes private documents, user credentials, or internal generation logs.
 */
router.get("/articles/:slug", async (req, res, next) => {
  try {
    const { slug } = req.params;
    if (!slug || !/^[a-f0-9]{16}$/i.test(slug)) {
      return next(new AppError("Invalid share link", 400, "INVALID_SHARE_SLUG"));
    }

    const article = await Draft.findOne({ shareSlug: slug, visibility: "public" })
      .select(
        "userId title content topic articleType audience difficulty tone wordCount readingTimeMinutes verificationSummary providersUsed currentVersion createdAt updatedAt shareSlug"
      )
      .lean();

    if (!article) {
      return next(new AppError("Shared article not found or is private", 404, "NOT_FOUND"));
    }

    const [citations, codeValidations] = await Promise.all([
      Citation.find({ articleId: article._id, userId: article.userId })
        .select("citationNumber documentName pageNumber sourceUrl verificationStatus")
        .sort({ citationNumber: 1 })
        .lean(),
      CodeValidationResult.find({ articleId: article._id, userId: article.userId })
        .select("blockIndex language status syntaxValid durationMs disclaimer")
        .sort({ blockIndex: 1 })
        .lean()
    ]);

    // Do not expose internal userId on public response
    delete article.userId;

    res.status(200).json({
      success: true,
      article: {
        ...article,
        citations,
        codeValidations
      }
    });
  } catch (err) {
    next(err);
  }
});

export default router;
