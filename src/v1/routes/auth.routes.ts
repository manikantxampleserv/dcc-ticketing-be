/**
 * Authentication routes
 *
 * Handles user registration, login, and profile retrieval.
 *
 * @module routes/auth
 */

import { Router } from "express";
import {
  login,
  register,
  getProfile,
  updateProfile,
  logout,
  getCaptcha,
} from "../controllers/auth.controller";
import { authenticateToken } from "../../middlewares/auth";
import { upload } from "../../utils/multer";

const router = Router();

/**
 * @route POST /auth/register
 * @desc Register a new user
 * @access Public
 */
router.post("/auth/register", register);

/**
 * @route GET /auth/captcha
 * @desc Generate a new SVG captcha challenge
 * @access Public
 */
router.get("/auth/captcha", getCaptcha);

/**
 * @route POST /auth/login
 * @desc Login user and return JWT
 * @access Public
 */
router.post("/auth/login", login);

/**
 * @route POST /auth/logout
 * @desc Logout current user
 * @access Private
 */
router.post("/auth/logout", authenticateToken, logout);

/**
 * @route GET /auth/me
 * @desc Get current user's profile
 * @access Private
 */
router.get("/auth/me", authenticateToken, getProfile);

router.put(
  "/auth/profile",
  authenticateToken,
  upload.single("avatar"),
  updateProfile,
);

export default router;
