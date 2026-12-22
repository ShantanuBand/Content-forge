import User from "../models/User.js";
import { env } from "../config/env.js";
import { AppError } from "../middleware/errorHandler.js";
import {
  registerUser,
  loginUser,
  rotateRefreshToken,
  logoutSession,
  logoutAllSessions,
  listUserSessions,
  revokeUserSession
} from "../services/authService.js";

function getCookieOptions() {
  const isProd = env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/",
    maxAge: env.JWT_REFRESH_EXPIRES_DAYS * 24 * 60 * 60 * 1000
  };
}

function getClearCookieOptions() {
  const isProd = env.NODE_ENV === "production";
  return {
    httpOnly: true,
    secure: isProd,
    sameSite: "lax",
    path: "/"
  };
}

function getClientMeta(req) {
  return {
    userAgent: req.headers["user-agent"] || "",
    ipAddress: req.ip || req.socket?.remoteAddress || ""
  };
}

export const register = async (req, res, next) => {
  try {
    const result = await registerUser(req.body, getClientMeta(req));
    res.cookie("cf_refresh_token", result.refreshToken, getCookieOptions());
    res.status(201).json({
      success: true,
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken
    });
  } catch (err) {
    next(err);
  }
};

export const login = async (req, res, next) => {
  try {
    const result = await loginUser(req.body, getClientMeta(req));
    res.cookie("cf_refresh_token", result.refreshToken, getCookieOptions());
    res.status(200).json({
      success: true,
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken
    });
  } catch (err) {
    next(err);
  }
};

export const refresh = async (req, res, next) => {
  try {
    const rawRefresh = req.cookies?.cf_refresh_token || req.body?.refreshToken;
    const result = await rotateRefreshToken(rawRefresh, getClientMeta(req));
    res.cookie("cf_refresh_token", result.refreshToken, getCookieOptions());
    res.status(200).json({
      success: true,
      user: result.user,
      accessToken: result.accessToken,
      refreshToken: result.refreshToken
    });
  } catch (err) {
    next(err);
  }
};

export const logout = async (req, res, next) => {
  try {
    const rawRefresh = req.cookies?.cf_refresh_token || req.body?.refreshToken;
    await logoutSession(rawRefresh);
    res.clearCookie("cf_refresh_token", getClearCookieOptions());
    res.status(200).json({ success: true, message: "Logged out successfully" });
  } catch (err) {
    next(err);
  }
};

export const logoutAll = async (req, res, next) => {
  try {
    await logoutAllSessions(req.user.id);
    res.clearCookie("cf_refresh_token", getClearCookieOptions());
    res.status(200).json({ success: true, message: "All sessions revoked" });
  } catch (err) {
    next(err);
  }
};

export const me = async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return next(new AppError("User not found", 404, "USER_NOT_FOUND"));
    }
    res.status(200).json({ success: true, user: user.toSafeJSON() });
  } catch (err) {
    next(err);
  }
};

export const updatePreferences = async (req, res, next) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return next(new AppError("User not found", 404, "USER_NOT_FOUND"));
    }
    const existingPrefs = user.preferences?.toObject ? user.preferences.toObject() : {};
    user.preferences = { ...existingPrefs, ...req.body };
    await user.save();
    res.status(200).json({ success: true, user: user.toSafeJSON() });
  } catch (err) {
    next(err);
  }
};

export const getSessions = async (req, res, next) => {
  try {
    const currentRefresh = req.cookies?.cf_refresh_token || null;
    const sessions = await listUserSessions(req.user.id, currentRefresh);
    res.status(200).json({ success: true, sessions });
  } catch (err) {
    next(err);
  }
};

export const deleteSession = async (req, res, next) => {
  try {
    await revokeUserSession(req.user.id, req.params.sessionId);
    res.status(200).json({ success: true, message: "Session revoked" });
  } catch (err) {
    next(err);
  }
};
