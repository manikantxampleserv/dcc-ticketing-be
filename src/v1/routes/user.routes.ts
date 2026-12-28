import { Router } from "express";
import {
  createUser,
  deleteUser,
  getUser,
  getUserReport,
  getUsersList,
  getUsersOption,
  updateUser,
  updateUserStatus,
} from "../controllers/user.controller";
import {
  authenticateToken,
  requireAdmin,
  requireSelfOrAdmin,
} from "../../middlewares/auth";
import { validate } from "../../middlewares/validate";
import { upload } from "../../utils/multer";
import {
  forgotPassword,
  resetPassword,
  resetPasswordWithOtp,
  verifyResetOtp,
} from "v1/controllers/forgetPassword";
import { body } from "express-validator";
const routes = Router();

routes.post(
  "/users",
  authenticateToken,
  requireAdmin,
  upload.single("avatar"),
  createUser,
);

routes.get("/users", authenticateToken, (req, res) => getUsersList(req, res));

routes.get("/users-option", authenticateToken, (req, res) =>
  getUsersOption(req, res),
);

routes.get("/users/:id/report", authenticateToken, (req, res) =>
  getUserReport(req, res),
);

routes.get("/users/:id", authenticateToken, (req, res) => getUser(req, res));

routes.put(
  "/users/:id",
  authenticateToken,
  requireSelfOrAdmin,
  upload.single("avatar"),
  updateUser,
);

routes.delete("/users", authenticateToken, requireAdmin, deleteUser);
routes.patch("/users/status/:id", authenticateToken, requireAdmin, (req, res) =>
  updateUserStatus(req, res),
);

routes.post(
  "/forgot-password",
  body("email").isEmail(),
  validate,
  forgotPassword,
);

routes.post(
  "/reset-password/:token",
  body("password").isLength({ min: 8 }),
  validate,
  resetPassword,
);

// OTP flow
routes.post(
  "/forgot-password/verify-otp",
  body("email").isEmail(),
  body("otp").isLength({ min: 4 }),
  validate,
  verifyResetOtp,
);
routes.post(
  "/forgot-password/reset-with-otp",
  body("email").isEmail(),
  body("otp").isLength({ min: 4 }),
  body("password").isLength({ min: 8 }),
  validate,
  resetPasswordWithOtp,
);

export default routes;
