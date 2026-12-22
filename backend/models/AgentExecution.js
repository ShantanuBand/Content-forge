import mongoose from "mongoose";

const agentExecutionSchema = new mongoose.Schema(
  {
    jobId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "GenerationJob",
      required: true,
      index: true
    },
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },
    stageName: { type: String, required: true },
    agentName: { type: String, required: true },
    status: {
      type: String,
      enum: ["pending", "running", "completed", "failed", "skipped", "cancelled"],
      default: "pending"
    },
    attempt: { type: Number, default: 1 },
    inputSummary: { type: mongoose.Schema.Types.Mixed, default: {} },
    outputData: { type: mongoose.Schema.Types.Mixed, default: null },
    provider: { type: String, default: "" },
    model: { type: String, default: "" },
    promptTokens: { type: Number, default: 0 },
    completionTokens: { type: Number, default: 0 },
    totalTokens: { type: Number, default: 0 },
    estimatedCostUsd: { type: Number, default: 0 },
    latencyMs: { type: Number, default: 0 },
    errorMessage: { type: String, default: "" },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null }
  },
  { timestamps: true }
);

agentExecutionSchema.index({ jobId: 1, stageName: 1, attempt: -1 });

export default mongoose.model("AgentExecution", agentExecutionSchema);
