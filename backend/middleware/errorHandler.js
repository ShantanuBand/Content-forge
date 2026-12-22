import { logger, redactSensitiveText } from "../config/logger.js";
import { env } from "../config/env.js";

export class AppError extends Error {
  constructor(message, statusCode = 500, code = "INTERNAL_ERROR", details = null) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
  }
}

export function notFoundHandler(req, res) {
  res.status(404).json({
    success: false,
    code: "NOT_FOUND",
    message: `Route ${req.method} ${req.originalUrl} not found`
  });
}

export function errorHandler(err, req, res, _next) {
  const statusCode = err.statusCode || (err.name === "MulterError" ? 400 : 500);
  const code = err.code || (err.name === "MulterError" ? "UPLOAD_ERROR" : "INTERNAL_ERROR");

  const safeMessage = redactSensitiveText(
    statusCode >= 500 && env.NODE_ENV === "production"
      ? "An internal server error occurred"
      : err.message || "Internal Server Error"
  );

  logger.error(
    {
      err: {
        message: redactSensitiveText(err.message || ""),
        code,
        statusCode,
        stack: env.NODE_ENV !== "production" ? redactSensitiveText(err.stack || "") : undefined
      },
      method: req.method,
      path: req.originalUrl,
      userId: req.user?.id || null
    },
    "Request error"
  );

  res.status(statusCode).json({
    success: false,
    code,
    message: safeMessage,
    ...(err.details ? { details: err.details } : {})
  });
}
