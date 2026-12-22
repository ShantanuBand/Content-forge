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
  let statusCode = err.statusCode || err.status || 500;
  let code = err.code || "INTERNAL_ERROR";
  let rawMessage = err.message || "Internal Server Error";

  // Map body-parser, Multer, and Mongoose errors to accurate HTTP status codes
  if (err.type === "entity.parse.failed" || (err instanceof SyntaxError && err.status === 400 && "body" in err)) {
    statusCode = 400;
    code = "INVALID_JSON";
    rawMessage = "Malformed JSON request payload";
  } else if (err.type === "entity.too.large" || err.code === "LIMIT_FILE_SIZE") {
    statusCode = 413;
    code = err.code === "LIMIT_FILE_SIZE" ? "LIMIT_FILE_SIZE" : "PAYLOAD_TOO_LARGE";
    rawMessage =
      err.code === "LIMIT_FILE_SIZE"
        ? `Uploaded file exceeds maximum allowed size (${env.MAX_UPLOAD_SIZE_MB} MB)`
        : "Request payload exceeds size limit";
  } else if (err.name === "MulterError") {
    statusCode = 400;
    code = err.code || "UPLOAD_ERROR";
  } else if (err.name === "CastError") {
    statusCode = 400;
    code = "INVALID_ID";
    rawMessage = `Invalid identifier format for '${err.path || "id"}'`;
  } else if (err.name === "ValidationError" && err.errors) {
    statusCode = 400;
    code = "VALIDATION_ERROR";
    rawMessage = "Database schema validation failed";
  } else if (err.code === 11000) {
    statusCode = 409;
    code = "DUPLICATE_RESOURCE";
    rawMessage = "A resource with this unique value already exists";
  }

  const safeMessage = redactSensitiveText(
    statusCode >= 500 && env.NODE_ENV === "production"
      ? "An internal server error occurred"
      : rawMessage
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
