import mongoose from "mongoose";

const stageSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    label: { type: String, required: true },
    status: {
      type: String,
      enum: ["pending", "running", "completed", "failed", "cancelled", "skipped"],
      default: "pending"
    },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    durationMs: { type: Number, default: 0 },
    error: { type: String, default: "" },
    attempts: { type: Number, default: 0 },
    provider: { type: String, default: "" },
    model: { type: String, default: "" },
    tokenUsage: {
      promptTokens: { type: Number, default: 0 },
      completionTokens: { type: Number, default: 0 },
      totalTokens: { type: Number, default: 0 }
    }
  },
  { _id: false }
);

const eventSchema = new mongoose.Schema(
  {
    eventId: { type: Number },
    type: { type: String },
    stage: { type: String },
    message: { type: String },
    data: { type: mongoose.Schema.Types.Mixed },
    timestamp: { type: Date }
  },
  { _id: false }
);

const generationJobSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    topic: { type: String, required: true, trim: true },
    articleType: { type: String, default: "guide" },
    audience: { type: String, default: "software engineers" },
    difficulty: { type: String, default: "intermediate" },
    tone: { type: String, default: "technical" },
    selectedDocumentIds: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: "Document",
      default: []
    },
    preferredProvider: { type: String, default: "auto" },
    status: {
      type: String,
      enum: ["queued", "running", "completed", "failed", "cancelled"],
      default: "queued",
      index: true
    },
    currentStage: { type: String, default: "understanding_topic" },
    stages: { type: [stageSchema], default: [] },
    intermediateState: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    partialContent: { type: String, default: "" },
    partialTitle: { type: String, default: "" },
    resultDraftId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Draft",
      default: null
    },
    totalDurationMs: { type: Number, default: 0 },
    totalTokens: { type: Number, default: 0 },
    estimatedCostUsd: { type: Number, default: 0 },
    errorMessage: { type: String, default: "" },
    cancelledAt: { type: Date, default: null },
    dedupeKey: { type: String, default: "", index: true },
    events: {
      type: [eventSchema],
      default: []
    }
  },
  { timestamps: true }
);

generationJobSchema.index({ userId: 1, createdAt: -1 });

export default mongoose.model("GenerationJob", generationJobSchema);
