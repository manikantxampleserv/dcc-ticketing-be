"use strict";
/**
 * Authentication routes
 *
 * Handles user registration, login, and profile retrieval.
 *
 * @module routes/auth
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const auth_controller_1 = require("../controllers/auth.controller");
const auth_1 = require("../../middlewares/auth");
const multer_1 = require("../../utils/multer");
const router = (0, express_1.Router)();
/**
 * @route POST /auth/register
 * @desc Register a new user
 * @access Public
 */
router.post("/auth/register", auth_controller_1.register);
/**
 * @route GET /auth/captcha
 * @desc Generate a new SVG captcha challenge
 * @access Public
 */
router.get("/auth/captcha", auth_controller_1.getCaptcha);
/**
 * @route POST /auth/login
 * @desc Login user and return JWT
 * @access Public
 */
router.post("/auth/login", auth_controller_1.login);
/**
 * @route POST /auth/logout
 * @desc Logout current user
 * @access Private
 */
router.post("/auth/logout", auth_1.authenticateToken, auth_controller_1.logout);
/**
 * @route GET /auth/me
 * @desc Get current user's profile
 * @access Private
 */
router.get("/auth/me", auth_1.authenticateToken, auth_controller_1.getProfile);
router.put("/auth/profile", auth_1.authenticateToken, multer_1.upload.single("avatar"), auth_controller_1.updateProfile);
exports.default = router;
