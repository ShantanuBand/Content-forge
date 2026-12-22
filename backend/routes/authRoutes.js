import express from "express";
import {
  register,
  login,
  refresh,
  logout,
  logoutAll,
  me,
  updatePreferences,
  getSessions,
  deleteSession
} from "../controllers/authController.js";
import { requireAuth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { authRateLimiter } from "../middleware/rateLimiters.js";
import {
  registerSchema,
  loginSchema,
  preferencesSchema
} from "../validators/authValidators.js";

const router = express.Router();

router.post("/register", authRateLimiter, validate(registerSchema), register);
router.post("/login", authRateLimiter, validate(loginSchema), login);
router.post("/refresh", authRateLimiter, refresh);
router.post("/logout", logout);
router.post("/logout-all", requireAuth, logoutAll);
router.get("/me", requireAuth, me);
router.patch("/preferences", requireAuth, validate(preferencesSchema), updatePreferences);
router.get("/sessions", requireAuth, getSessions);
router.delete("/sessions/:sessionId", requireAuth, deleteSession);

export default router;
