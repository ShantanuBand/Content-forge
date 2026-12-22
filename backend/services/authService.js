import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import crypto from "crypto";
import User from "../models/User.js";
import RefreshToken from "../models/RefreshToken.js";
import { env } from "../config/env.js";
import { AppError } from "../middleware/errorHandler.js";
import { sha256 } from "../utils/security.js";

const BCRYPT_ROUNDS = env.NODE_ENV === "test" ? 6 : 12;

function signAccessToken(user) {
  return jwt.sign(
    {
      sub: user._id.toString(),
      email: user.email,
      role: user.role,
      type: "access"
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN }
  );
}

function signRefreshToken(user, familyId) {
  const jti = crypto.randomUUID();
  return jwt.sign(
    {
      sub: user._id.toString(),
      familyId,
      jti,
      type: "refresh"
    },
    env.JWT_REFRESH_SECRET,
    { expiresIn: `${env.JWT_REFRESH_EXPIRES_DAYS}d` }
  );
}

async function issueSessionTokens(user, meta = {}, existingFamilyId = null) {
  const familyId = existingFamilyId || crypto.randomUUID();
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user, familyId);
  const tokenHash = sha256(refreshToken);

  const expiresAt = new Date(
    Date.now() + env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000
  );

  await RefreshToken.create({
    userId: user._id,
    tokenHash,
    familyId,
    expiresAt,
    userAgent: (meta.userAgent || "").slice(0, 250),
    ipAddress: (meta.ipAddress || "").slice(0, 64)
  });

  return { accessToken, refreshToken, expiresAt, familyId };
}

export async function registerUser({ name, email, password }, meta = {}) {
  const existing = await User.findOne({ email: email.toLowerCase() });
  if (existing) {
    throw new AppError("An account with this email already exists", 409, "EMAIL_EXISTS");
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
  const user = await User.create({
    name,
    email: email.toLowerCase(),
    passwordHash,
    lastLoginAt: new Date()
  });

  const tokens = await issueSessionTokens(user, meta);
  return { user: user.toSafeJSON(), ...tokens };
}

export async function loginUser({ email, password }, meta = {}) {
  const user = await User.findOne({ email: email.toLowerCase() });
  if (!user || !user.isActive) {
    throw new AppError("Invalid email or password", 401, "INVALID_CREDENTIALS");
  }

  const matches = await bcrypt.compare(password, user.passwordHash);
  if (!matches) {
    throw new AppError("Invalid email or password", 401, "INVALID_CREDENTIALS");
  }

  user.lastLoginAt = new Date();
  await user.save();

  const tokens = await issueSessionTokens(user, meta);
  return { user: user.toSafeJSON(), ...tokens };
}

export async function rotateRefreshToken(rawRefreshToken, meta = {}) {
  if (!rawRefreshToken) {
    throw new AppError("Refresh token missing", 401, "MISSING_REFRESH_TOKEN");
  }

  let payload;
  try {
    payload = jwt.verify(rawRefreshToken, env.JWT_REFRESH_SECRET);
  } catch {
    throw new AppError("Invalid or expired refresh token", 401, "INVALID_REFRESH_TOKEN");
  }

  if (payload.type !== "refresh") {
    throw new AppError("Invalid token type", 401, "INVALID_REFRESH_TOKEN");
  }

  const incomingHash = sha256(rawRefreshToken);
  const existingRecord = await RefreshToken.findOne({ tokenHash: incomingHash });

  if (!existingRecord) {
    // Unknown token in family -> revoke family defensively
    if (payload.familyId) {
      await RefreshToken.updateMany(
        { familyId: payload.familyId, revokedAt: null },
        { $set: { revokedAt: new Date() } }
      );
    }
    throw new AppError("Refresh session not found", 401, "SESSION_NOT_FOUND");
  }

  // Refresh token reuse detection
  if (existingRecord.revokedAt) {
    await RefreshToken.updateMany(
      { familyId: existingRecord.familyId, revokedAt: null },
      { $set: { revokedAt: new Date() } }
    );
    throw new AppError(
      "Refresh token reuse detected. All sessions in this family were revoked.",
      401,
      "TOKEN_REUSE_DETECTED"
    );
  }

  if (existingRecord.expiresAt < new Date()) {
    throw new AppError("Refresh token expired", 401, "REFRESH_TOKEN_EXPIRED");
  }

  const user = await User.findById(existingRecord.userId);
  if (!user || !user.isActive) {
    throw new AppError("User account inactive", 401, "ACCOUNT_INACTIVE");
  }

  const nextTokens = await issueSessionTokens(user, meta, existingRecord.familyId);
  existingRecord.revokedAt = new Date();
  existingRecord.replacedByTokenHash = sha256(nextTokens.refreshToken);
  await existingRecord.save();

  return { user: user.toSafeJSON(), ...nextTokens };
}

export async function logoutSession(rawRefreshToken) {
  if (!rawRefreshToken) return;
  const tokenHash = sha256(rawRefreshToken);
  await RefreshToken.findOneAndUpdate(
    { tokenHash, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
}

export async function logoutAllSessions(userId) {
  await RefreshToken.updateMany(
    { userId, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
}

export async function listUserSessions(userId, currentRawRefreshToken = null) {
  const currentHash = currentRawRefreshToken ? sha256(currentRawRefreshToken) : null;
  const sessions = await RefreshToken.find({
    userId,
    revokedAt: null,
    expiresAt: { $gt: new Date() }
  })
    .sort({ createdAt: -1 })
    .lean();

  return sessions.map((s) => ({
    id: s._id.toString(),
    userAgent: s.userAgent || "Unknown client",
    ipAddress: s.ipAddress || "Unknown",
    createdAt: s.createdAt,
    expiresAt: s.expiresAt,
    isCurrent: currentHash ? s.tokenHash === currentHash : false
  }));
}

export async function revokeUserSession(userId, sessionId) {
  const record = await RefreshToken.findOne({ _id: sessionId, userId });
  if (!record) {
    throw new AppError("Session not found", 404, "SESSION_NOT_FOUND");
  }
  record.revokedAt = new Date();
  await record.save();
}
