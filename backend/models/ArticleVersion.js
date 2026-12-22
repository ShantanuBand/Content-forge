import mongoose from "mongoose";

const articleVersionSchema = new mongoose.Schema(
  {
    articleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Draft",
      required: true,
      index: true
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    versionNumber: {
      type: Number,
      required: true
    },
    title: {
      type: String,
      required: true,
      trim: true
    },
    content: {
      type: String,
      required: true
    },
    summary: {
      type: String,
      default: "Revision saved"
    },
    diffStats: {
      addedLines: { type: Number, default: 0 },
      removedLines: { type: Number, default: 0 },
      modifiedLines: { type: Number, default: 0 }
    },
    authorType: {
      type: String,
      enum: ["user", "ai", "system"],
      default: "user"
    },
    checkpointName: {
      type: String,
      trim: true,
      default: ""
    },
    restoredFromVersion: {
      type: Number,
      default: null
    }
  },
  { timestamps: true }
);

articleVersionSchema.index({ articleId: 1, versionNumber: -1 }, { unique: true });

export default mongoose.model("ArticleVersion", articleVersionSchema);
