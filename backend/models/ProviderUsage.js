import mongoose from "mongoose";

const providerUsageSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      index: true,
      default: null
    },
    jobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "GenerationJob",
      default: null
    },
    provider: {
      type: String,
      enum: ["groq", "gemini", "openai", "fallback"],
      required: true,
      index: true
    },
    model: { type: String, required: true },
    stageName: { type: String, default: "general" },
    success: { type: Boolean, required: true, index: true },
    errorType: { type: String, default: "" },
    latencyMs: { type: Number, default: 0 },
    promptTokens: { type: Number, default: 0 },
    completionTokens: { type: Number, default: 0 },
    totalTokens: { type: Number, default: 0 },
    estimatedCostUsd: { type: Number, default: 0 },
    isFallback: { type: Boolean, default: false }
  },
  { timestamps: true }
);

providerUsageSchema.index({ userId: 1, createdAt: -1 });
providerUsageSchema.index({ provider: 1, createdAt: -1 });

export default mongoose.model("ProviderUsage", providerUsageSchema);
