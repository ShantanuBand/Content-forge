import mongoose from "mongoose";

const codeValidationResultSchema = new mongoose.Schema(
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
    blockIndex: { type: Number, required: true },
    language: { type: String, required: true },
    code: { type: String, required: true },
    status: {
      type: String,
      enum: [
        "not_validated",
        "syntax_valid",
        "execution_passed",
        "execution_failed",
        "unsupported_language",
        "manual_verification_required"
      ],
      default: "not_validated"
    },
    syntaxValid: { type: Boolean, default: false },
    stdout: { type: String, default: "" },
    stderr: { type: String, default: "" },
    exitCode: { type: Number, default: null },
    durationMs: { type: Number, default: 0 },
    errorMessage: { type: String, default: "" },
    suggestedFix: { type: String, default: "" },
    disclaimer: {
      type: String,
      default:
        "Runtime execution verifies only that the snippet ran without uncaught errors in an isolated sandbox; it does not prove full logical correctness."
    },
    validatedAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

codeValidationResultSchema.index({ articleId: 1, blockIndex: 1 });

export default mongoose.model("CodeValidationResult", codeValidationResultSchema);
