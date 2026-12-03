import prisma from "../../utils/prisma.config";
import { Request, Response } from "express";
import bcryptjs from "bcryptjs";
import jwt from "jsonwebtoken";
import { AuthRequest } from "../../middlewares/auth";
import logger from "../../config/logger";
import {
  ensureUserSignatureColumn,
  processSignatureHtml,
} from "../../utils/userSignature";
import { deleteFile, uploadFile } from "../../utils/blackbaze";

export function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {}
) {
  return res.status(status).json({
    success: false,
    error: { code, message, ...extra },
  });
}
export async function register(req: Request, res: Response): Promise<void> {
  try {
    const {
      username,
      email,
      password,
      first_name,
      last_name,
      role_id = "Agent",
      department_id,
      phone,
    } = req.body;

    if (!username || !email || !password || !first_name || !last_name) {
      res.status(400).json({
        error: "Missing required fields",
        required: ["username", "email", "password", "first_name", "last_name"],
      });
      return;
    }

    const existingUserByEmail = await prisma.users.findUnique({
      where: { email },
    });
    if (existingUserByEmail) {
      res.status(409).json({ error: "User with this email already exists" });
      return;
    }

    const existingUserByUsername = await prisma.users.findUnique({
      where: { username },
    });
    if (existingUserByUsername) {
      res.status(409).json({ error: "User with this username already exists" });
      return;
    }

    const hashedPassword = await bcryptjs.hash(password, 10);

    const user = await prisma.users.create({
      data: {
        username,
        email,
        password_hash: hashedPassword,
        first_name,
        last_name,
        role_id,
        department_id,
        phone,
      },
      select: {
        id: true,
        username: true,
        email: true,
        first_name: true,
        last_name: true,
        role_id: true,
        department_id: true,
        phone: true,
        created_at: true,
        updated_at: true,
      },
    });

    const JWT_SECRET = process.env.JWT_SECRET || "SUPPORT_SECRET_KEY";
    const payload = {
      id: user.id,
      username: user.username,
      email: user.email,
      first_name: user.first_name,
      last_name: user.last_name,
      role_id: user.role_id,
      department_id: user.department_id,
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: "24h" });

    logger.info(`User registered successfully: ${user.email}`);

    res.status(201).json({
      message: "User registered successfully",
      user,
      token,
    });
  } catch (error) {
    logger.error(`Registration error: ${error}`);
    res
      .status(500)
      .json({ error: "Internal server error during registration" });
  }
}

export async function login(req: Request, res: Response): Promise<void> {
  try {
    const rawEmail = req.body?.email;
    const email = typeof rawEmail === "string" ? rawEmail.trim() : "";
    const password = req.body?.password ? String(req.body.password) : "";
    logger.info(`Login attempt for email: ${email}`);

    if (!email || !password) {
      res.status(400).json({
        success: false,
        message: "Email and password are required.",
        error: "Missing required fields",
        required: ["email", "password"],
      });
      return;
    }

    await ensureUserSignatureColumn();

    const user = await prisma.users.findUnique({
      where: { email },
      include: {
        user_role: true,
      },
    });

    if (!user) {
      logger.error(`User found: No`);
    } else {
      logger.success(`User found: Yes`);
    }
    if (!user) {
      res.status(401).json({ success: false, error: "Invalid credentials" });
      return;
    }
    if (user.is_active === false) {
      res.status(401).json({ error: "Account is deactivated" });
      return;
    }
    const isValidPassword = await bcryptjs.compare(
      password,
      user.password_hash
    );
    console.log("isValidate : ", isValidPassword);
    if (!isValidPassword) {
      res.status(401).json({
        success: false,
        error: "Invalid credentials",
      });
      // res.status(401).json({ message: "Invalid credentials" });
      return;
    }

    await prisma.users.update({
      where: { id: user.id },
      data: { last_login_at: new Date() },
    });

    const JWT_SECRET = process.env.JWT_SECRET || "SUPPORT_SECRET_KEY";
    const payload = {
      id: user.id,
      username: user.username,
      email: user.email,
      first_name: user.first_name,
      last_name: user.last_name,
      role_id_id: user.role_id,
      department_id: user.department_id,
      role_name: user.user_role?.name || "",
      signature: user.signature || "",
    };

    const token = jwt.sign(payload, JWT_SECRET, { expiresIn: "24h" });

    logger.success(`Login successful for user: ${user.email}`);

    res.json({
      message: "Login successful",
      user: payload,
      token,
    });
  } catch (error: any) {
    console.error(error);

    // Prisma connection pool timeout error
    if (
      error.message &&
      error.message.includes(
        "Timed out fetching a new connection from the connection pool"
      )
    ) {
      res.status(503).json({
        success: false,
        message:
          "Service temporarily unavailable. The server is experiencing high load. Please try again in a few moments.",
      });
    } else {
      res.status(500).json({
        success: false,
        message: "An unexpected error occurred during login. Please try again.",
      });
    }
  }
}

export async function getProfile(
  req: AuthRequest,
  res: Response
): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    await ensureUserSignatureColumn();

    const user = await prisma.users.findUnique({
      where: { id: userId },
      select: {
        id: true,
        username: true,
        email: true,
        first_name: true,
        last_name: true,
        role_id: true,
        department_id: true,
        phone: true,
        avatar: true,
        signature: true,
        is_active: true,
        last_login_at: true,
        created_at: true,
        updated_at: true,
        tickets: {
          select: {
            id: true,
            status: true,
            priority: true,
            ticket_number: true,
            subject: true,
            sla_status: true,
            source: true,
            created_at: true,
            updated_at: true,
            sla_priority: true,
          },
        },
        user_role: { select: { id: true, name: true } },
        user_department: { select: { id: true, department_name: true } },
      },
    });

    if (!user) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    if (user.is_active === false) {
      res.status(401).json({ error: "Account is deactivated" });
      return;
    }
    const totals = await prisma.tickets.count({
      where: { OR: [{ assigned_agent_id: userId }, { assigned_by: userId }] },
    });
    const ActiveTotals = await prisma.tickets.count({
      where: {
        OR: [{ assigned_agent_id: userId }, { assigned_by: userId }],
        status: {
          in: ["Open", "In Progress"],
        },
      },
    });

    res.json({
      message: "Profile retrieved successfully",
      user: { ...user, total_tickets: totals, active_tickets: ActiveTotals },
    });
  } catch (error) {
    logger.error(`Get profile error: ${error}`);
    res
      .status(500)
      .json({ error: "Internal server error while fetching profile" });
  }
}

export async function updateProfile(
  req: any,
  res: Response
): Promise<void> {
  try {
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const { first_name, last_name, email, phone, avatar, department_id, signature } = req.body;

    await ensureUserSignatureColumn();

    const existingUser = await prisma.users.findUnique({
      where: { id: userId },
    });

    if (!existingUser) {
      res.status(404).json({ error: "User not found" });
      return;
    }

    if (existingUser.is_active === false) {
      res.status(401).json({ error: "Account is deactivated" });
      return;
    }

    if (email && email !== existingUser.email) {
      const emailExists = await prisma.users.findUnique({ where: { email: String(email).trim() } });
      if (emailExists) {
        res.status(409).json({ error: "User with this email already exists" });
        return;
      }
    }

    const updateData: any = {};
    if (first_name !== undefined && String(first_name).trim()) {
      updateData.first_name = String(first_name).trim();
    }
    if (last_name !== undefined && String(last_name).trim()) {
      updateData.last_name = String(last_name).trim();
    }
    if (email !== undefined && String(email).trim()) {
      updateData.email = String(email).trim();
    }
    if (phone !== undefined) updateData.phone = phone;
    if (department_id !== undefined && department_id !== "" && !Number.isNaN(Number(department_id))) {
      updateData.department_id = Number(department_id);
    }
    if (signature !== undefined) {
      updateData.signature = await processSignatureHtml(
        signature,
        `user-sig-${userId}`,
      );
    }
    if (req.file) {
      if (existingUser.avatar) {
        const filePath = existingUser.avatar.replace(
          `${process.env.BACKBLAZE_BUCKET_URL}/`,
          "",
        );
        await deleteFile(filePath).catch(() => {});
      }
      const fileName = `avatars/${Date.now()}_${req.file.originalname}`;
      updateData.avatar = await uploadFile(
        req.file.buffer,
        fileName,
        req.file.mimetype,
      );
    } else if (typeof avatar === "string" && avatar.trim()) {
      updateData.avatar = avatar;
    }

    const updatedUser = await prisma.users.update({
      where: { id: userId },
      data: updateData,
      select: {
        id: true,
        username: true,
        email: true,
        first_name: true,
        last_name: true,
        role_id: true,
        department_id: true,
        phone: true,
        avatar: true,
        signature: true,
        is_active: true,
        last_login_at: true,
        created_at: true,
        updated_at: true,
        user_role: { select: { id: true, name: true } },
        user_department: { select: { id: true, department_name: true } },
      },
    });

    res.json({
      message: "Profile updated successfully",
      user: updatedUser,
    });
  } catch (error) {
    logger.error(`Update profile error: ${error}`);
    res
      .status(500)
      .json({ error: "Internal server error while updating profile" });
  }
}
