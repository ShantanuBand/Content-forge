import mongoose from "mongoose";

const citationSchema = new mongoose.Schema(
  {
    articleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Draft",
      index: true,
      default: null
    },
    jobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "GenerationJob",
      index: true,
      default: null
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    citationNumber: { type: Number, required: true },
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Document",
      required: true
    },
    documentName: { type: String, required: true },
    chunkId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "DocumentChunk",
      required: true
    },
    pageNumber: { type: Number, default: null },
    sourceUrl: { type: String, default: "" },
    excerpt: { type: String, required: true },
    similarityScore: { type: Number, default: 0 },
    claimText: { type: String, default: "" },
    verificationStatus: {
      type: String,
      enum: ["verified", "unverified", "inconsistent", "source_deleted"],
      default: "verified"
    }
  },
  { timestamps: true }
);

citationSchema.index({ articleId: 1, citationNumber: 1 });
citationSchema.index({ jobId: 1, citationNumber: 1 });

export default mongoose.model("Citation", citationSchema);
