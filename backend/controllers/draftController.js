import mongoose from "mongoose";
import crypto from "crypto";
import Draft from "../models/Draft.js";
import ArticleVersion from "../models/ArticleVersion.js";
import Citation from "../models/Citation.js";
import CodeValidationResult from "../models/CodeValidationResult.js";
import Document from "../models/Document.js";
import DocumentChunk from "../models/DocumentChunk.js";
import GenerationJob from "../models/GenerationJob.js";
import { AppError } from "../middleware/errorHandler.js";
import { computeLineDiff, createVersionSnapshot } from "../services/versionService.js";
import { claimLegacyDraftsForUser } from "../services/migrationService.js";

const isValidObjectId = (id) => mongoose.Types.ObjectId.isValid(id);

function assertOwnership(draft, userId) {
  if (!draft.userId || draft.userId.toString() !== userId) {
    throw new AppError("You do not have permission to modify this article", 403, "FORBIDDEN");
  }
}

export const getAllDrafts = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 12));
    const search = (req.query.search || "").trim();
    const visibility = req.query.visibility;
    const difficulty = req.query.difficulty;

    const filter = { userId: req.user.id };
    if (visibility && ["private", "public"].includes(visibility)) {
      filter.visibility = visibility;
    }
    if (difficulty && ["beginner", "intermediate", "advanced"].includes(difficulty)) {
      filter.difficulty = difficulty;
    }
    if (search) {
      filter.$or = [
        { title: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } },
        { content: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } },
        { topic: { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } }
      ];
    }

    const [drafts, total] = await Promise.all([
      Draft.find(filter)
        .sort({ updatedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Draft.countDocuments(filter)
    ]);

    res.status(200).json({
      success: true,
      drafts,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit))
    });
  } catch (error) {
    next(error);
  }
};

export const getDraftById = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return next(new AppError("Invalid Draft ID format", 400, "INVALID_ID"));
    }

    const draft = await Draft.findById(id).lean();
    if (!draft) {
      return next(new AppError("Draft not found", 404, "NOT_FOUND"));
    }

    const isOwner = draft.userId && draft.userId.toString() === req.user.id;
    const isPublic = draft.visibility === "public";

    if (!isOwner && !isPublic) {
      return next(new AppError("Access denied to private article", 403, "FORBIDDEN"));
    }

    let [citations, codeValidations, versionCount] = await Promise.all([
      Citation.find({ articleId: draft._id }).sort({ citationNumber: 1 }).lean(),
      CodeValidationResult.find({ articleId: draft._id }).sort({ blockIndex: 1 }).lean(),
      ArticleVersion.countDocuments({ articleId: draft._id })
    ]);

    if (citations.length === 0 && draft.generationJobId && draft.userId) {
      citations = await Citation.find({ jobId: draft.generationJobId, userId: draft.userId })
        .sort({ citationNumber: 1 })
        .lean();
    }

    // Never expose private uploaded document excerpts to non-owners viewing a public article
    if (!isOwner) {
      citations = citations.map((c) => ({
        citationNumber: c.citationNumber,
        documentName: c.documentName,
        pageNumber: c.pageNumber,
        sourceUrl: c.sourceUrl || "",
        verificationStatus: c.verificationStatus
      }));
    }

    res.status(200).json({
      ...draft,
      citations,
      codeValidations,
      versionCount,
      isOwner
    });
  } catch (error) {
    next(error);
  }
};

export const createDraft = async (req, res, next) => {
  try {
    const {
      title,
      content,
      topic,
      articleType,
      audience,
      difficulty,
      tone,
      visibility,
      generationJobId,
      providersUsed,
      verificationSummary,
      citations: inputCitations,
      codeValidations: inputCodeValidations
    } = req.body;

    const shareSlug =
      visibility === "public" ? crypto.randomBytes(8).toString("hex") : undefined;

    let verifiedJobId = null;
    if (generationJobId) {
      if (!isValidObjectId(generationJobId)) {
        return next(new AppError("Invalid generationJobId format", 400, "INVALID_ID"));
      }
      const ownedJob = await GenerationJob.findById(generationJobId).select("userId").lean();
      if (ownedJob) {
        if (ownedJob.userId.toString() !== req.user.id) {
          return next(new AppError("You do not have permission to link this generation job", 403, "FORBIDDEN"));
        }
        verifiedJobId = ownedJob._id;
      }
    }

    // Verify any explicitly supplied citation references belong strictly to the authenticated user
    let verifiedCitationsToInsert = [];
    if (!verifiedJobId && Array.isArray(inputCitations) && inputCitations.length > 0) {
      const validPairs = inputCitations.filter(
        (c) => c && isValidObjectId(c.documentId) && isValidObjectId(c.chunkId)
      );
      if (validPairs.length > 0) {
        const chunkIds = validPairs.map((c) => new mongoose.Types.ObjectId(c.chunkId));
        const docIds = validPairs.map((c) => new mongoose.Types.ObjectId(c.documentId));
        const [ownedChunks, ownedDocs] = await Promise.all([
          DocumentChunk.find({ _id: { $in: chunkIds }, userId: req.user.id }).lean(),
          Document.find({ _id: { $in: docIds }, userId: req.user.id }).select("_id title sourceUrl").lean()
        ]);
        const chunkMap = new Map(ownedChunks.map((ch) => [ch._id.toString(), ch]));
        const docMap = new Map(ownedDocs.map((d) => [d._id.toString(), d]));

        for (let idx = 0; idx < validPairs.length; idx += 1) {
          const ref = validPairs[idx];
          const ch = chunkMap.get(String(ref.chunkId));
          const doc = docMap.get(String(ref.documentId));
          if (!ch || !doc || ch.documentId.toString() !== doc._id.toString()) {
            return next(new AppError("Referenced citation source not found or unauthorized", 403, "FORBIDDEN"));
          }
          verifiedCitationsToInsert.push({
            userId: req.user.id,
            citationNumber: ref.citationNumber || idx + 1,
            documentId: doc._id,
            documentName: doc.title,
            chunkId: ch._id,
            pageNumber: ch.pageNumber ?? null,
            sourceUrl: doc.sourceUrl || "",
            excerpt: ch.content,
            similarityScore: 0,
            verificationStatus: "verified"
          });
        }
      }
    }

    const draft = await Draft.create({
      userId: req.user.id,
      title: title.trim(),
      content: content.trim(),
      topic: topic || "",
      articleType: articleType || "guide",
      audience: audience || "software engineers",
      difficulty: difficulty || "intermediate",
      tone: tone || "technical",
      visibility: visibility || "private",
      ...(shareSlug ? { shareSlug } : {}),
      generationJobId: verifiedJobId,
      providersUsed: Array.isArray(providersUsed) ? providersUsed : [],
      verificationSummary: verificationSummary || undefined,
      currentVersion: 1
    });

    await ArticleVersion.create({
      articleId: draft._id,
      userId: req.user.id,
      versionNumber: 1,
      title: draft.title,
      content: draft.content,
      summary: verifiedJobId ? "Generated by multi-agent AI pipeline" : "Initial draft created",
      authorType: verifiedJobId ? "ai" : "user",
      checkpointName: "Initial Version"
    });

    let linkedCitationCount = 0;
    if (verifiedJobId) {
      const [citRes] = await Promise.all([
        Citation.updateMany(
          { jobId: verifiedJobId, userId: req.user.id },
          { $set: { articleId: draft._id } }
        ),
        CodeValidationResult.updateMany(
          { jobId: verifiedJobId, userId: req.user.id },
          { $set: { articleId: draft._id } }
        )
      ]);
      linkedCitationCount = citRes?.modifiedCount || citRes?.matchedCount || 0;
    }

    if (linkedCitationCount === 0 && verifiedCitationsToInsert.length > 0) {
      await Citation.insertMany(
        verifiedCitationsToInsert.map((c) => ({ ...c, articleId: draft._id }))
      );
    }

    if (Array.isArray(inputCodeValidations) && inputCodeValidations.length > 0 && !verifiedJobId) {
      const docs = inputCodeValidations.map((cv, idx) => ({
        articleId: draft._id,
        userId: req.user.id,
        blockIndex: cv.blockIndex ?? idx,
        language: cv.language || "text",
        code: cv.code || "",
        status: cv.status || "not_validated",
        syntaxValid: Boolean(cv.syntaxValid),
        stdout: cv.stdout || "",
        stderr: cv.stderr || "",
        exitCode: cv.exitCode ?? null,
        durationMs: cv.durationMs || 0,
        errorMessage: cv.errorMessage || "",
        suggestedFix: cv.suggestedFix || ""
      }));
      await CodeValidationResult.insertMany(docs);
    }

    res.status(201).json(draft);
  } catch (error) {
    next(error);
  }
};

export const updateDraft = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return next(new AppError("Invalid Draft ID format", 400, "INVALID_ID"));
    }

    const draft = await Draft.findById(id);
    if (!draft) {
      return next(new AppError("Draft not found to update", 404, "NOT_FOUND"));
    }

    assertOwnership(draft, req.user.id);

    const previousContent = draft.content;
    const previousTitle = draft.title;
    const {
      title,
      content,
      topic,
      articleType,
      audience,
      difficulty,
      tone,
      visibility,
      checkpointName,
      authorType,
      summary
    } = req.body;

    if (title !== undefined) draft.title = title.trim();
    if (content !== undefined) draft.content = content.trim();
    if (topic !== undefined) draft.topic = topic;
    if (articleType !== undefined) draft.articleType = articleType;
    if (audience !== undefined) draft.audience = audience;
    if (difficulty !== undefined) draft.difficulty = difficulty;
    if (tone !== undefined) draft.tone = tone;
    if (visibility !== undefined) {
      draft.visibility = visibility;
      if (visibility === "public" && !draft.shareSlug) {
        draft.shareSlug = crypto.randomBytes(8).toString("hex");
      }
    }

    await draft.save();

    const contentChanged =
      (title !== undefined && title.trim() !== previousTitle) ||
      (content !== undefined && content.trim() !== previousContent) ||
      Boolean(checkpointName);

    if (contentChanged) {
      await createVersionSnapshot({
        article: draft,
        userId: req.user.id,
        authorType: authorType || "user",
        summary: summary || (checkpointName ? `Checkpoint: ${checkpointName}` : "Updated article"),
        checkpointName: checkpointName || "",
        previousContent
      });

      // Revalidate existing citations against edited content
      if (content !== undefined && content.trim() !== previousContent) {
        const existingCitations = await Citation.find({ articleId: draft._id });
        const lowerArticle = draft.content.toLowerCase();
        for (const cit of existingCitations) {
          if (cit.verificationStatus === "source_deleted") continue;
          const terms = (cit.excerpt || "")
            .toLowerCase()
            .split(/\W+/)
            .filter((t) => t.length >= 5);
          const sample = terms.slice(0, 12);
          const overlap = sample.filter((t) => lowerArticle.includes(t)).length;
          const nextStatus = sample.length > 0 && overlap >= 1 ? "verified" : "unverified";
          if (cit.verificationStatus !== nextStatus) {
            cit.verificationStatus = nextStatus;
            await cit.save();
          }
        }
      }
    }

    res.status(200).json(draft);
  } catch (error) {
    next(error);
  }
};

export const deleteDraft = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return next(new AppError("Invalid Draft ID format", 400, "INVALID_ID"));
    }

    const draft = await Draft.findById(id);
    if (!draft) {
      return next(new AppError("Draft not found to delete", 404, "NOT_FOUND"));
    }

    assertOwnership(draft, req.user.id);

    await Promise.all([
      Draft.findByIdAndDelete(id),
      ArticleVersion.deleteMany({ articleId: id }),
      Citation.deleteMany({ articleId: id }),
      CodeValidationResult.deleteMany({ articleId: id })
    ]);

    res.status(200).json({ success: true, message: "Draft deleted successfully", id });
  } catch (error) {
    next(error);
  }
};

export const updateVisibility = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { visibility } = req.body;
    if (!isValidObjectId(id)) {
      return next(new AppError("Invalid Draft ID format", 400, "INVALID_ID"));
    }
    if (!["private", "public"].includes(visibility)) {
      return next(new AppError("Visibility must be private or public", 400, "INVALID_VISIBILITY"));
    }

    const draft = await Draft.findById(id);
    if (!draft) return next(new AppError("Article not found", 404, "NOT_FOUND"));
    assertOwnership(draft, req.user.id);

    draft.visibility = visibility;
    if (visibility === "public" && !draft.shareSlug) {
      draft.shareSlug = crypto.randomBytes(8).toString("hex");
    }
    await draft.save();

    res.status(200).json({
      success: true,
      visibility: draft.visibility,
      shareSlug: draft.visibility === "public" ? draft.shareSlug : null
    });
  } catch (error) {
    next(error);
  }
};

export const getArticleVersions = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidObjectId(id)) {
      return next(new AppError("Invalid Article ID", 400, "INVALID_ID"));
    }

    const draft = await Draft.findById(id).lean();
    if (!draft) return next(new AppError("Article not found", 404, "NOT_FOUND"));
    assertOwnership(draft, req.user.id);

    const versions = await ArticleVersion.find({ articleId: id })
      .sort({ versionNumber: -1 })
      .lean();

    res.status(200).json({ success: true, versions, currentVersion: draft.currentVersion });
  } catch (error) {
    next(error);
  }
};

export const compareArticleVersions = async (req, res, next) => {
  try {
    const { id } = req.params;
    const fromRaw = String(req.query.from || "");
    const toRaw = String(req.query.to || "");
    const fromNum = /^\d+$/.test(fromRaw) ? parseInt(fromRaw, 10) : NaN;
    const toNum = /^\d+$/.test(toRaw) ? parseInt(toRaw, 10) : NaN;

    if (!isValidObjectId(id) || Number.isNaN(fromNum) || Number.isNaN(toNum) || fromNum < 1 || toNum < 1) {
      return next(new AppError("Invalid article ID or version numbers", 400, "INVALID_PARAMS"));
    }

    const draft = await Draft.findById(id).lean();
    if (!draft) return next(new AppError("Article not found", 404, "NOT_FOUND"));
    assertOwnership(draft, req.user.id);

    const [fromVer, toVer] = await Promise.all([
      ArticleVersion.findOne({ articleId: id, versionNumber: fromNum }).lean(),
      ArticleVersion.findOne({ articleId: id, versionNumber: toNum }).lean()
    ]);

    if (!fromVer || !toVer) {
      return next(new AppError("One or both versions not found", 404, "VERSION_NOT_FOUND"));
    }

    const diff = computeLineDiff(fromVer.content, toVer.content);
    res.status(200).json({
      success: true,
      from: fromVer,
      to: toVer,
      titleChanged: fromVer.title !== toVer.title,
      ...diff
    });
  } catch (error) {
    next(error);
  }
};

export const createCheckpoint = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { checkpointName, summary } = req.body;
    if (!isValidObjectId(id)) return next(new AppError("Invalid Article ID", 400, "INVALID_ID"));
    if (!checkpointName || !checkpointName.trim()) {
      return next(new AppError("Checkpoint name is required", 400, "VALIDATION_ERROR"));
    }

    const draft = await Draft.findById(id);
    if (!draft) return next(new AppError("Article not found", 404, "NOT_FOUND"));
    assertOwnership(draft, req.user.id);

    const version = await createVersionSnapshot({
      article: draft,
      userId: req.user.id,
      authorType: "user",
      summary: summary || `Checkpoint: ${checkpointName.trim()}`,
      checkpointName: checkpointName.trim()
    });

    res.status(201).json({ success: true, version });
  } catch (error) {
    next(error);
  }
};

export const restoreArticleVersion = async (req, res, next) => {
  try {
    const { id, versionNumber } = req.params;
    const targetNum = parseInt(versionNumber, 10);
    if (!isValidObjectId(id) || Number.isNaN(targetNum)) {
      return next(new AppError("Invalid Article ID or version number", 400, "INVALID_PARAMS"));
    }

    const draft = await Draft.findById(id);
    if (!draft) return next(new AppError("Article not found", 404, "NOT_FOUND"));
    assertOwnership(draft, req.user.id);

    const targetVersion = await ArticleVersion.findOne({
      articleId: id,
      versionNumber: targetNum
    }).lean();

    if (!targetVersion) {
      return next(new AppError("Target version not found", 404, "VERSION_NOT_FOUND"));
    }

    const previousContent = draft.content;
    draft.title = targetVersion.title;
    draft.content = targetVersion.content;
    await draft.save();

    const newVersion = await createVersionSnapshot({
      article: draft,
      userId: req.user.id,
      authorType: "user",
      summary: `Restored from v${targetNum}`,
      checkpointName: `Restored v${targetNum}`,
      restoredFromVersion: targetNum,
      previousContent
    });

    res.status(200).json({
      success: true,
      draft,
      restoredVersion: newVersion
    });
  } catch (error) {
    next(error);
  }
};

export const claimLegacyDrafts = async (req, res, next) => {
  try {
    if (req.user?.role !== "admin") {
      return next(
        new AppError("Only administrators can claim legacy unowned drafts", 403, "FORBIDDEN")
      );
    }
    const claimedCount = await claimLegacyDraftsForUser(req.user.id);
    res.status(200).json({
      success: true,
      claimedCount,
      message: `${claimedCount} legacy draft(s) assigned to your account`
    });
  } catch (error) {
    next(error);
  }
};
