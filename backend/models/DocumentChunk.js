import mongoose from "mongoose";

const documentChunkSchema = new mongoose.Schema(
  {
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Document",
      required: true,
      index: true
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    chunkIndex: {
      type: Number,
      required: true
    },
    content: {
      type: String,
      required: true
    },
    pageNumber: {
      type: Number,
      default: null
    },
    startChar: {
      type: Number,
      default: 0
    },
    endChar: {
      type: Number,
      default: 0
    },
    tokenEstimate: {
      type: Number,
      default: 0
    },
    embedding: {
      type: [Number],
      required: true
    },
    embeddingModel: {
      type: String,
      required: true
    },
    dimensions: {
      type: Number,
      required: true
    },
    metadata: {
      documentName: { type: String, default: "" },
      sourceUrl: { type: String, default: "" },
      sourceType: { type: String, default: "" }
    }
  },
  { timestamps: true }
);

documentChunkSchema.index({ userId: 1, documentId: 1, chunkIndex: 1 });

export default mongoose.model("DocumentChunk", documentChunkSchema);
