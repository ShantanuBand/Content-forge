import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { AppError } from "./errorHandler.js";

function extractToken(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    return authHeader.slice(7).trim();
  }
  if (req.cookies?.cf_access_token) {
    return req.cookies.cf_access_token;
  }
  return null;
}

export function requireAuth(req, _res, next) {
  const token = extractToken(req);
  if (!token) {
    return next(new AppError("Authentication required", 401, "UNAUTHORIZED"));
  }

  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ["HS256"] });
    if (payload.type !== "access") {
      return next(new AppError("Invalid token type", 401, "INVALID_TOKEN"));
    }
    req.user = {
      id: payload.sub,
      email: payload.email,
      role: payload.role || "user"
    };
    return next();
  } catch (err) {
    if (err.name === "TokenExpiredError") {
      return next(new AppError("Access token expired", 401, "TOKEN_EXPIRED"));
    }
    return next(new AppError("Invalid authentication token", 401, "INVALID_TOKEN"));
  }
}

export function optionalAuth(req, _res, next) {
  const token = extractToken(req);
  if (!token) {
    req.user = null;
    return next();
  }

  try {
    const payload = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ["HS256"] });
    if (payload.type === "access") {
      req.user = {
        id: payload.sub,
        email: payload.email,
        role: payload.role || "user"
      };
    } else {
      req.user = null;
    }
  } catch {
    req.user = null;
  }
  return next();
}
