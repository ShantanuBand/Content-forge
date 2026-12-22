import mongoose from "mongoose";
import Document from "../models/Document.js";
import DocumentChunk from "../models/DocumentChunk.js";
import Citation from "../models/Citation.js";
import { AppError } from "../middleware/errorHandler.js";
import { detectFileType, validateFileMagicBytes } from "../services/rag/textExtractor.js";
import { processDocumentPipeline } from "../services/rag/documentProcessor.js";
import { searchRelevantChunks } from "../services/rag/vectorSearchService.js";
import { validateExternalUrl, sha256 } from "../utils/security.js";
import { enqueueDocumentProcessing } from "../queues/queueService.js";

const isValidId = (id) => mongoose.Types.ObjectId.isValid(id);

export const uploadDocument = async (req, res, next) => {
  try {
    if (!req.file) {
      return next(new AppError("No file uploaded", 400, "MISSING_FILE"));
    }

    const { originalname, mimetype, size, buffer } = req.file;
    const sourceType = detectFileType(originalname, mimetype);
    if (!sourceType) {
      return next(
        new AppError(
          "Unsupported file type. Allowed formats: PDF, TXT, MD, DOCX",
          400,
          "UNSUPPORTED_FILE_TYPE"
        )
      );
    }

    // Validate magic bytes & non-empty content upfront before persisting
    try {
      validateFileMagicBytes(buffer, sourceType);
    } catch (validationErr) {
      return next(new AppError(validationErr.message, 400, "INVALID_FILE_CONTENT"));
    }

    const fileHash = sha256(buffer);
    const duplicateByFile = await Document.findOne({
      userId: req.user.id,
      status: "ready",
      "metadata.fileHash": fileHash
    }).lean();
    if (duplicateByFile) {
      return next(
        new AppError(
          `Duplicate document: "${duplicateByFile.title}" with identical content is already indexed.`,
          409,
          "DUPLICATE_DOCUMENT",
          { existingDocumentId: duplicateByFile._id.toString() }
        )
      );
    }

    const title = (req.body.title || originalname).trim().slice(0, 200);
    const chunkSize = Math.min(4000, Math.max(200, parseInt(req.body.chunkSize, 10) || 900));
    const chunkOverlap = Math.min(1000, Math.max(0, parseInt(req.body.chunkOverlap, 10) || 180));

    const doc = await Document.create({
      userId: req.user.id,
      title,
      originalName: originalname,
      sourceType,
      mimeType: mimetype,
      fileSize: size,
      status: "pending",
      metadata: { fileHash }
    });

    const waitSync = req.query.wait === "true" || req.body.wait === "true";

    if (waitSync) {
      const processed = await processDocumentPipeline({
        documentId: doc._id,
        buffer,
        sourceType,
        chunkSize,
        chunkOverlap
      });
      return res.status(201).json({ success: true, document: processed });
    }

    await enqueueDocumentProcessing({
      documentId: doc._id.toString(),
      bufferBase64: buffer.toString("base64"),
      sourceType,
      chunkSize,
      chunkOverlap
    });

    return res.status(201).json({ success: true, document: doc });
  } catch (err) {
    return next(err);
  }
};

export const ingestUrlDocument = async (req, res, next) => {
  try {
    const { url, title, chunkSize = 900, chunkOverlap = 180 } = req.body;

    // SSRF validation synchronously before accepting job
    try {
      await validateExternalUrl(url);
    } catch (ssrfErr) {
      return next(new AppError(ssrfErr.message, 400, "UNSAFE_URL"));
    }

    const doc = await Document.create({
      userId: req.user.id,
      title: (title || url).trim().slice(0, 200),
      originalName: url,
      sourceType: "url",
      mimeType: "text/html",
      sourceUrl: url,
      status: "pending"
    });

    const waitSync = req.query.wait === "true";
    if (waitSync) {
      const processed = await processDocumentPipeline({
        documentId: doc._id,
        sourceType: "url",
        rawUrl: url,
        chunkSize,
        chunkOverlap
      });
      return res.status(201).json({ success: true, document: processed });
    }

    await enqueueDocumentProcessing({
      documentId: doc._id.toString(),
      sourceType: "url",
      rawUrl: url,
      chunkSize,
      chunkOverlap
    });

    return res.status(201).json({ success: true, document: doc });
  } catch (err) {
    return next(err);
  }
};

export const listDocuments = async (req, res, next) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const search = (req.query.search || "").trim();
    const status = req.query.status;

    const filter = { userId: req.user.id };
    if (status && ["pending", "processing", "ready", "failed"].includes(status)) {
      filter.status = status;
    }
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.$or = [
        { title: { $regex: escaped, $options: "i" } },
        { originalName: { $regex: escaped, $options: "i" } }
      ];
    }

    const [documents, total] = await Promise.all([
      Document.find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Document.countDocuments(filter)
    ]);

    res.status(200).json({
      success: true,
      documents,
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit))
    });
  } catch (err) {
    next(err);
  }
};

export const getDocumentById = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      return next(new AppError("Invalid Document ID", 400, "INVALID_ID"));
    }

    const doc = await Document.findById(id).lean();
    if (!doc) return next(new AppError("Document not found", 404, "NOT_FOUND"));
    if (doc.userId.toString() !== req.user.id) {
      return next(new AppError("Access denied", 403, "FORBIDDEN"));
    }

    const chunks = await DocumentChunk.find({ documentId: doc._id })
      .select("chunkIndex content pageNumber startChar endChar tokenEstimate")
      .sort({ chunkIndex: 1 })
      .limit(50)
      .lean();

    res.status(200).json({ success: true, document: doc, chunks });
  } catch (err) {
    next(err);
  }
};

export const deleteDocument = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!isValidId(id)) {
      return next(new AppError("Invalid Document ID", 400, "INVALID_ID"));
    }

    const doc = await Document.findById(id);
    if (!doc) return next(new AppError("Document not found", 404, "NOT_FOUND"));
    if (doc.userId.toString() !== req.user.id) {
      return next(new AppError("Access denied", 403, "FORBIDDEN"));
    }

    await Promise.all([
      Document.findByIdAndDelete(id),
      DocumentChunk.deleteMany({ documentId: id }),
      Citation.updateMany(
        { documentId: id, userId: req.user.id },
        { $set: { verificationStatus: "source_deleted" } }
      )
    ]);

    res.status(200).json({ success: true, message: "Document deleted", id });
  } catch (err) {
    next(err);
  }
};

export const searchDocuments = async (req, res, next) => {
  try {
    const { query, documentIds = [], topK = 6 } = req.body;
    const result = await searchRelevantChunks({
      userId: req.user.id,
      query,
      documentIds,
      topK
    });
    res.status(200).json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};
