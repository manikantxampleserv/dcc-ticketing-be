import crypto from "crypto";
import { Request, Response } from "express";
import prisma from "../../utils/prisma.config";
import { generateResetToken, verifyResetToken } from "types/passwordResetToken";
import { sendSystemEmail } from "types/sendForgetPasswordEmail";
import bcrypt from "bcryptjs";
import { escapeEmailHtml, renderEmailDocument } from "../../utils/emailTemplate";

const timingSafeEqualString = (a: string, b: string): boolean => {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
};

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
      process.env.FRONTEND_URL || "https://ticketing.dcctz.com",
    )
      .trim()
      .replace(/\/+$/, "");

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
    const otp = crypto.randomInt(100000, 1000000).toString();

    await prisma.users.update({
      where: { id: user.id },
      data: {
        reset_otp: otp,
        reset_otp_expiry: new Date(Date.now() + 10 * 60 * 1000), // 10 min
        reset_otp_attempts: 0,
      },
    });

    /* ---------------- SEND EMAIL ---------------- */
    const fullName =
      `${user.first_name || ""} ${user.last_name || ""}`.trim() || "User";
    const resetHtml = renderEmailDocument({
      title: "Password Reset Request",
      emailType: "password-reset",
      accentColor: "#2563eb",
      headerTitle: "Password Reset Request",
      headerSubtitle: "DCC Ticketing System",
      bodySectionsHtml: `
        <tr>
          <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff; font-size:14px; line-height:1.6; color:#1e293b;">
            <p style="margin:0 0 10px 0;">Hi ${escapeEmailHtml(fullName)},</p>
            <p style="margin:0 0 16px 0; color:#475569;">We received a request to reset the password for your Ticketing System account. You can use either option below:</p>

            <div style="margin:0 0 14px 0; padding:14px 16px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
              <div style="font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:0.4px; color:#0f172a; margin-bottom:6px;">
                Option 1 · Reset via Secure Link
              </div>
              <p style="margin:0 0 12px 0; font-size:13px; color:#475569;">Click the button below to securely reset your password (valid for 10 minutes):</p>
              <a href="${escapeEmailHtml(
                resetUrl,
              )}" style="display:inline-block; padding:10px 18px; background-color:#2563eb; color:#ffffff; text-decoration:none; border-radius:8px; font-size:13px; font-weight:600;">
                Reset Password
              </a>
            </div>

            <div style="margin:0 0 14px 0; padding:14px 16px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
              <div style="font-size:12px; font-weight:700; text-transform:uppercase; letter-spacing:0.4px; color:#0f172a; margin-bottom:6px;">
                Option 2 · One-Time Password (OTP)
              </div>
              <p style="margin:0 0 10px 0; font-size:13px; color:#475569;">Enter this code on the reset screen (valid for 10 minutes):</p>
              <div style="display:inline-block; font-size:20px; font-weight:700; letter-spacing:4px; color:#0f172a; background-color:#ffffff; border:1px solid #cbd5e1; padding:8px 16px; border-radius:6px;">
                ${escapeEmailHtml(otp)}
              </div>
            </div>

            <p style="margin:0; font-size:12px; color:#64748b;">If you did not request a password reset, you can safely ignore this email.</p>
          </td>
        </tr>`,
      cardFooterHtml: "DCC Ticketing Support Team · Do not share your reset link or OTP.",
    });

    await sendSystemEmail({
      to: user.email,
      subject: "Password Reset Request – Ticketing System",
      html: resetHtml,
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

    if (!timingSafeEqualString(user.reset_otp, otp)) {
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

    if (!email || !otp || !password) {
      return res.status(400).json({
        success: false,
        message: "Email, OTP, and new password are required.",
      });
    }

    if (password.length < 8) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 8 characters long.",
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

    if (!user || !user.reset_otp) {
      return res.status(400).json({
        success: false,
        message: "OTP session is invalid or expired. Please request a new OTP.",
      });
    }

    if ((user.reset_otp_attempts || 0) >= 5) {
      return res.status(429).json({
        success: false,
        message: "Too many invalid attempts. Please request a new OTP.",
      });
    }

    if (!timingSafeEqualString(user.reset_otp, otp)) {
      await prisma.users.update({
        where: { id: user.id },
        data: { reset_otp_attempts: { increment: 1 } },
      });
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
