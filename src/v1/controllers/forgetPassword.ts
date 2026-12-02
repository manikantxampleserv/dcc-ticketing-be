import { Request, Response } from "express";
import { PrismaClient } from "@prisma/client";
import { generateResetToken, verifyResetToken } from "types/passwordResetToken";
import { sendSystemEmail } from "types/sendForgetPasswordEmail";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

export const forgotPassword = async (req: Request, res: Response) => {
  try {
    const rawEmail = req.body?.email;
    const email = typeof rawEmail === "string" ? rawEmail.trim() : "";
    if (!email) {
      return res.status(400).json({
        success: false,
        message: "Email is required.",
      });
    }

    const frontendBase = String(
      req.body?.FRONTEND_URL ||
        process.env.FRONTEND_URL ||
        req.headers.origin ||
        "https://ticketing.dcctz.com",
    ).replace(/\/+$/, "");

    const user = await prisma.users.findFirst({
      where: { email, is_active: true },
      select: { id: true, email: true, first_name: true, last_name: true },
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: "No active user found with this email.",
      });
    }

    /* ---------------- RESET LINK ---------------- */
    const token = generateResetToken(user);
    const resetUrl = `${frontendBase}/reset-password?token=${encodeURIComponent(
      token,
    )}`;

    /* ---------------- OTP GENERATION ---------------- */
    const otp = Math.floor(100000 + Math.random() * 900000).toString();

    await prisma.users.update({
      where: { id: user.id },
      data: {
        reset_otp: otp,
        reset_otp_expiry: new Date(Date.now() + 10 * 60 * 1000), // 10 min
        reset_otp_attempts: 0,
      },
    });

    /* ---------------- SEND EMAIL ---------------- */
    await sendSystemEmail({
      to: user.email,
      subject: "Password Reset Request – Ticketing System",
      html: `
    <div style="font-family: Arial, sans-serif; color: #333; line-height: 1.6;">
      <p>Dear ${user.first_name} ${user.last_name},</p>

      <p>
        We received a request to reset the password for your Ticketing System account.
        You can reset your password using one of the options below.
      </p>

      <h3>Option 1: Reset via Secure Link</h3>
      <p>
        Click the button below to securely reset your password:
      </p>
      <p>
        <a 
          href="${resetUrl}" 
          style="
            display: inline-block;
            padding: 10px 16px;
            background-color: #2563eb;
            color: #ffffff;
            text-decoration: none;
            border-radius: 4px;
            font-weight: 600;
          "
        >
          Reset Password
        </a>
      </p>

      <p style="font-size: 13px; color: #666;">
        This link is valid for 10 minutes and can be used only once.
      </p>

      <hr style="margin: 24px 0;" />

      <h3>Option 2: Reset using One-Time Password (OTP)</h3>
      <p>
        Enter the following OTP to reset your password:
      </p>

      <p style="
        font-size: 22px;
        font-weight: bold;
        letter-spacing: 3px;
        background: #f3f4f6;
        display: inline-block;
        padding: 10px 16px;
        border-radius: 4px;
      ">
        ${otp}
      </p>

      <p style="font-size: 13px; color: #666;">
        This OTP is valid for 10 minutes. Do not share it with anyone.
      </p>

      <p>
        If you did not request a password reset, please ignore this email.
        Your account remains secure.
      </p>

      <p style="margin-top: 24px;">
        Regards,<br />
        <strong>Ticketing System Support Team</strong>
      </p>
    </div>
  `,
    });

    return res.json({
      success: true,
      message: "Reset link and OTP sent to your email.",
    });
  } catch (error: any) {
    console.error("❌ Error in forgotPassword:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to send password reset email. Please try again.",
    });
  }
};

export const resetPassword = async (req: Request, res: Response) => {
  try {
    const { token } = req.params;
    const { password } = req.body;

    if (!password || String(password).length < 6) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 6 characters long.",
      });
    }

    const payload = verifyResetToken(token);

    if (payload.type !== "password_reset") {
      return res.status(400).json({ success: false, message: "Invalid token" });
    }

    const passwordHash = await bcrypt.hash(String(password), 12);

    await prisma.users.update({
      where: { id: payload.uid },
      data: {
        password_hash: passwordHash,
        reset_otp: null,
        reset_otp_expiry: null,
        reset_otp_attempts: 0,
        updated_at: new Date(),
      },
    });

    return res.json({ success: true, message: "Password reset successful" });
  } catch (err) {
    return res.status(400).json({
      success: false,
      message: "Reset link invalid or expired",
    });
  }
};

export const verifyResetOtp = async (req: Request, res: Response) => {
  try {
    const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
    const otp = typeof req.body?.otp === "string" || typeof req.body?.otp === "number"
      ? String(req.body.otp).trim()
      : "";

    if (!email || !otp) {
      return res.status(400).json({
        success: false,
        message: "Email and OTP are required.",
      });
    }

    const user = await prisma.users.findFirst({
      where: {
        email,
        is_active: true,
        reset_otp_expiry: { gt: new Date() },
      },
    });

    if (!user || !user.reset_otp) {
      return res.status(400).json({
        success: false,
        message: "Invalid or expired OTP.",
      });
    }

    if ((user.reset_otp_attempts || 0) >= 5) {
      return res
        .status(429)
        .json({ success: false, message: "Too many invalid attempts. Please request a new OTP." });
    }

    if (user.reset_otp !== otp) {
      await prisma.users.update({
        where: { id: user.id },
        data: { reset_otp_attempts: { increment: 1 } },
      });

      return res.status(400).json({
        success: false,
        message: "Invalid or expired OTP.",
      });
    }

    return res.status(200).json({ success: true, message: "OTP verified successfully" });
  } catch (error) {
    console.error("❌ Error in verifyResetOtp:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to verify OTP. Please try again.",
    });
  }
};

export const resetPasswordWithOtp = async (req: Request, res: Response) => {
  try {
    const email = typeof req.body?.email === "string" ? req.body.email.trim() : "";
    const otp =
      req.body?.otp !== undefined && req.body?.otp !== null
        ? String(req.body.otp).trim()
        : "";
    const password = req.body?.password ? String(req.body.password) : "";

    if (!email || !password) {
      return res.status(400).json({
        success: false,
        message: "Email and new password are required.",
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 6 characters long.",
      });
    }

    const user = await prisma.users.findFirst({
      where: {
        email,
        is_active: true,
        reset_otp: { not: null },
        reset_otp_expiry: { gt: new Date() },
      },
    });

    if (!user || (otp && user.reset_otp !== otp)) {
      return res.status(400).json({
        success: false,
        message: "OTP session is invalid or expired. Please verify OTP again.",
      });
    }

    const passwordHash = await bcrypt.hash(password, 12);

    await prisma.users.update({
      where: { id: user.id },
      data: {
        password_hash: passwordHash,
        reset_otp: null,
        reset_otp_expiry: null,
        reset_otp_attempts: 0,
        updated_at: new Date(),
      },
    });

    return res.status(200).json({ success: true, message: "Password reset successful" });
  } catch (error) {
    console.error("❌ Error in resetPasswordWithOtp:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to reset password. Please try again.",
    });
  }
};
