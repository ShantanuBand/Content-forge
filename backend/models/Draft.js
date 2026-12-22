import mongoose from "mongoose";

const draftSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
      default: null
    },
    isLegacy: {
      type: Boolean,
      default: false,
      index: true
    },
    title: { type: String, required: true, trim: true },
    content: { type: String, required: true },
    topic: { type: String, trim: true, default: "" },
    articleType: {
      type: String,
      enum: ["tutorial", "deep-dive", "architecture", "guide", "reference", "overview"],
      default: "guide"
    },
    audience: {
      type: String,
      default: "software engineers"
    },
    difficulty: {
      type: String,
      enum: ["beginner", "intermediate", "advanced"],
      default: "intermediate"
    },
    tone: {
      type: String,
      enum: ["technical", "conversational", "academic", "concise", "tutorial"],
      default: "technical"
    },
    visibility: {
      type: String,
      enum: ["private", "public"],
      default: "private",
      index: true
    },
    shareSlug: {
      type: String,
      unique: true,
      sparse: true
    },
    currentVersion: {
      type: Number,
      default: 1
    },
    generationJobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "GenerationJob",
      default: null
    },
    providersUsed: {
      type: [String],
      default: []
    },
    verificationSummary: {
      totalClaims: { type: Number, default: 0 },
      supportedClaims: { type: Number, default: 0 },
      unsupportedClaims: { type: Number, default: 0 },
      inconsistentClaims: { type: Number, default: 0 },
      hasSources: { type: Boolean, default: false },
      limitations: { type: [String], default: [] },
      claims: { type: [mongoose.Schema.Types.Mixed], default: [] }
    },
    wordCount: { type: Number, default: 0 },
    readingTimeMinutes: { type: Number, default: 1 }
  },
  { timestamps: true }
);

draftSchema.index({ userId: 1, createdAt: -1 });
draftSchema.index({ title: "text", content: "text", topic: "text" });

draftSchema.pre("save", function computeMetrics(next) {
  if (this.content) {
    const words = this.content.trim().split(/\s+/).filter(Boolean).length;
    this.wordCount = words;
    this.readingTimeMinutes = Math.max(1, Math.ceil(words / 200));
  }
  next();
});

export default mongoose.model("Draft", draftSchema);
