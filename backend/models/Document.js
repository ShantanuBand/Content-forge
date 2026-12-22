import mongoose from "mongoose";

const documentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    title: {
      type: String,
      required: true,
      trim: true
    },
    originalName: {
      type: String,
      required: true,
      trim: true
    },
    sourceType: {
      type: String,
      enum: ["pdf", "txt", "md", "docx", "url"],
      required: true
    },
    mimeType: {
      type: String,
      default: "text/plain"
    },
    fileSize: {
      type: Number,
      default: 0
    },
    sourceUrl: {
      type: String,
      default: ""
    },
    status: {
      type: String,
      enum: ["pending", "processing", "ready", "failed"],
      default: "pending",
      index: true
    },
    errorMessage: {
      type: String,
      default: ""
    },
    chunkCount: {
      type: Number,
      default: 0
    },
    totalCharacters: {
      type: Number,
      default: 0
    },
    pageCount: {
      type: Number,
      default: null
    },
    embeddingModel: {
      type: String,
      default: ""
    },
    embeddingDimensions: {
      type: Number,
      default: 384
    },
    contentHash: {
      type: String,
      default: "",
      index: true
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    }
  },
  { timestamps: true }
);

documentSchema.index({ userId: 1, createdAt: -1 });
documentSchema.index({ userId: 1, status: 1 });

export default mongoose.model("Document", documentSchema);
