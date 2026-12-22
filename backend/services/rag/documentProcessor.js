import Document from "../../models/Document.js";
import DocumentChunk from "../../models/DocumentChunk.js";
import { chunkDocumentText } from "./chunker.js";
import { generateEmbeddingsBatch } from "./embeddingService.js";
import { extractTextFromBuffer, extractTextFromUrl } from "./textExtractor.js";
import { sha256 } from "../../utils/security.js";
import { logger } from "../../config/logger.js";
import { AppError } from "../../middleware/errorHandler.js";

/**
 * Processes an uploaded file buffer or URL into cleaned chunks + vector embeddings in MongoDB.
 */
export async function processDocumentPipeline({
  documentId,
  buffer = null,
  sourceType,
  rawUrl = null,
  chunkSize = 900,
  chunkOverlap = 180
}) {
  const doc = await Document.findById(documentId);
  if (!doc) {
    throw new AppError("Document record not found", 404, "NOT_FOUND");
  }

  try {
    doc.status = "processing";
    doc.errorMessage = "";
    await doc.save();

    let extracted;
    if (sourceType === "url") {
      extracted = await extractTextFromUrl(rawUrl);
      if (!doc.title || doc.title === rawUrl) {
        doc.title = extracted.title || rawUrl;
      }
      doc.sourceUrl = extracted.url;
    } else {
      extracted = await extractTextFromBuffer(buffer, sourceType);
    }

    const contentHash = sha256(extracted.text);
    const duplicateDoc = await Document.findOne({
      userId: doc.userId,
      status: "ready",
      contentHash,
      _id: { $ne: doc._id }
    }).lean();

    if (duplicateDoc) {
      await Document.findByIdAndDelete(doc._id);
      throw new AppError(
        `Duplicate document: "${duplicateDoc.title}" with identical extracted content is already indexed.`,
        409,
        "DUPLICATE_DOCUMENT",
        { existingDocumentId: duplicateDoc._id.toString() }
      );
    }

    const chunks = chunkDocumentText(extracted.text, { chunkSize, chunkOverlap }).filter(
      (c) => c.content && c.content.trim().length > 0
    );

    if (chunks.length === 0) {
      throw new AppError("No valid text chunks could be produced from document", 422, "NO_VALID_CHUNKS");
    }

    const embeddings = await generateEmbeddingsBatch(chunks.map((c) => c.content));

    // Remove stale chunks if reprocessing
    await DocumentChunk.deleteMany({ documentId: doc._id });

    const chunkDocs = chunks.map((chunk, idx) => {
      const emb = embeddings[idx];
      if (!emb || !Array.isArray(emb.embedding) || !emb.embedding.some((v) => v !== 0)) {
        throw new AppError("Invalid zero embedding vector generated for chunk", 422, "INVALID_EMBEDDING");
      }
      return {
        documentId: doc._id,
        userId: doc.userId,
        chunkIndex: chunk.chunkIndex,
        content: chunk.content,
        pageNumber: chunk.pageNumber,
        startChar: chunk.startChar,
        endChar: chunk.endChar,
        tokenEstimate: chunk.tokenEstimate,
        embedding: emb.embedding,
        embeddingModel: emb.model,
        dimensions: emb.dimensions,
        metadata: {
          documentName: doc.title,
          sourceUrl: doc.sourceUrl || "",
          sourceType: doc.sourceType
        }
      };
    });

    await DocumentChunk.insertMany(chunkDocs);

    doc.status = "ready";
    doc.chunkCount = chunkDocs.length;
    doc.totalCharacters = extracted.text.length;
    doc.pageCount = extracted.pageCount ?? null;
    doc.embeddingModel = embeddings[0]?.model || "";
    doc.embeddingDimensions = embeddings[0]?.dimensions || 384;
    doc.contentHash = contentHash;
    doc.metadata = {
      ...(doc.metadata || {}),
      promptInjectionFlagged: extracted.promptInjectionFlagged,
      promptInjectionMatches: extracted.promptInjectionMatches
    };

    await doc.save();
    return doc;
  } catch (err) {
    logger.warn({ documentId, err: err.message }, "Document processing failed");
    if (err.code !== "DUPLICATE_DOCUMENT") {
      doc.status = "failed";
      doc.errorMessage = err.message || "Document processing failed";
      await doc.save().catch(() => {});
    }
    throw err;
  }
}
