"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.sendError = sendError;
exports.register = register;
exports.login = login;
exports.getProfile = getProfile;
exports.updateProfile = updateProfile;
exports.logout = logout;
const axios_1 = __importDefault(require("axios"));
const prisma_config_1 = __importDefault(require("../../utils/prisma.config"));
const bcryptjs_1 = __importDefault(require("bcryptjs"));
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const logger_1 = __importDefault(require("../../config/logger"));
const userSignature_1 = require("../../utils/userSignature");
const blackbaze_1 = require("../../utils/blackbaze");
function sendError(res, status, code, message, extra = {}) {
    return res.status(status).json({
        success: false,
        error: Object.assign({ code, message }, extra),
    });
}
function register(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        try {
            const { username, email, password, first_name, last_name, department_id, phone, } = req.body;
            if (!username || !email || !password || !first_name || !last_name) {
                res.status(400).json({
                    error: "Missing required fields",
                    required: ["username", "email", "password", "first_name", "last_name"],
                });
                return;
            }
            const JWT_SECRET = process.env.JWT_SECRET;
            if (!JWT_SECRET) {
                res.status(500).json({ error: "Server auth configuration missing" });
                return;
            }
            const existingUserByEmail = yield prisma_config_1.default.users.findUnique({
                where: { email },
            });
            if (existingUserByEmail) {
                res.status(409).json({ error: "User with this email already exists" });
                return;
            }
            const existingUserByUsername = yield prisma_config_1.default.users.findUnique({
                where: { username },
            });
            if (existingUserByUsername) {
                res.status(409).json({ error: "User with this username already exists" });
                return;
            }
            // Never trust client-supplied role_id on public registration; always resolve Agent role server-side
            const defaultRole = yield prisma_config_1.default.role.findFirst({
                where: { name: "Agent" },
                select: { id: true },
            });
            if (!defaultRole) {
                res.status(500).json({ error: "Default Agent role is not configured" });
                return;
            }
            const parsedDepartmentId = Number(department_id);
            if (!Number.isInteger(parsedDepartmentId) || parsedDepartmentId <= 0) {
                res.status(400).json({ error: "A valid department_id is required" });
                return;
            }
            const hashedPassword = yield bcryptjs_1.default.hash(password, 10);
            const user = yield prisma_config_1.default.users.create({
                data: {
                    username,
                    email,
                    password_hash: hashedPassword,
                    first_name,
                    last_name,
                    role_id: defaultRole.id,
                    department_id: parsedDepartmentId,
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
            const payload = {
                id: user.id,
                username: user.username,
                email: user.email,
                first_name: user.first_name,
                last_name: user.last_name,
                role_id_id: user.role_id,
                role_name: "Agent",
                department_id: user.department_id,
            };
            const token = jsonwebtoken_1.default.sign(payload, JWT_SECRET, { expiresIn: "24h" });
            logger_1.default.info(`User registered successfully: ${user.email}`);
            res.status(201).json({
                message: "User registered successfully",
                user,
                token,
            });
        }
        catch (error) {
            logger_1.default.error(`Registration error: ${error}`);
            res
                .status(500)
                .json({ error: "Internal server error during registration" });
        }
    });
}
const CLOUDFLARE_TEST_SECRET_KEY = "1x0000000000000000000000000000000AA";
const isDevTsRuntime = process.env.NODE_ENV !== "production" && __filename.endsWith(".ts");
function verifyTurnstileToken(token, remoteIp) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a;
        const configuredSecret = process.env.TURNSTILE_SECRET_KEY;
        if (!configuredSecret)
            return true;
        // In local ts-node dev, allow Cloudflare's test widget token without changing .env for prod
        const secretKey = isDevTsRuntime && token.startsWith("XXXX.DUMMY.TOKEN.")
            ? CLOUDFLARE_TEST_SECRET_KEY
            : configuredSecret;
        const params = new URLSearchParams();
        params.append("secret", secretKey);
        params.append("response", token);
        if (remoteIp) {
            params.append("remoteip", remoteIp);
        }
        const response = yield axios_1.default.post("https://challenges.cloudflare.com/turnstile/v0/siteverify", params.toString(), {
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            timeout: 8000,
        });
        return Boolean((_a = response.data) === null || _a === void 0 ? void 0 : _a.success);
    });
}
function login(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a, _b, _c, _d;
        try {
            const rawEmail = (_a = req.body) === null || _a === void 0 ? void 0 : _a.email;
            const email = typeof rawEmail === "string" ? rawEmail.trim() : "";
            const password = ((_b = req.body) === null || _b === void 0 ? void 0 : _b.password) ? String(req.body.password) : "";
            const captchaToken = typeof ((_c = req.body) === null || _c === void 0 ? void 0 : _c.captchaToken) === "string"
                ? req.body.captchaToken.trim()
                : "";
            logger_1.default.info(`Login attempt for email: ${email}`);
            if (!email || !password) {
                res.status(400).json({
                    success: false,
                    message: "Email and password are required.",
                    error: "Missing required fields",
                    required: ["email", "password"],
                });
                return;
            }
            if (process.env.TURNSTILE_SECRET_KEY) {
                if (!captchaToken) {
                    res.status(400).json({
                        success: false,
                        message: "Please complete the security verification.",
                        error: "Missing captcha token",
                    });
                    return;
                }
                try {
                    const isCaptchaValid = yield verifyTurnstileToken(captchaToken, req.ip);
                    if (!isCaptchaValid) {
                        res.status(403).json({
                            success: false,
                            message: "Security verification failed. Please try again.",
                            error: "Invalid captcha token",
                        });
                        return;
                    }
                }
                catch (captchaErr) {
                    logger_1.default.error(`Turnstile verification request failed: ${captchaErr}`);
                    res.status(502).json({
                        success: false,
                        message: "Unable to verify security check. Please try again.",
                        error: "Captcha verification service error",
                    });
                    return;
                }
            }
            yield (0, userSignature_1.ensureUserSignatureColumn)();
            const user = yield prisma_config_1.default.users.findUnique({
                where: { email },
                include: {
                    user_role: true,
                },
            });
            if (!user) {
                logger_1.default.error(`User found: No`);
            }
            else {
                logger_1.default.success(`User found: Yes`);
            }
            if (!user) {
                res.status(401).json({ success: false, error: "Invalid credentials" });
                return;
            }
            if (user.is_active === false) {
                res.status(401).json({ error: "Account is deactivated" });
                return;
            }
            const isValidPassword = yield bcryptjs_1.default.compare(password, user.password_hash);
            console.log("isValidate : ", isValidPassword);
            if (!isValidPassword) {
                res.status(401).json({
                    success: false,
                    error: "Invalid credentials",
                });
                // res.status(401).json({ message: "Invalid credentials" });
                return;
            }
            yield prisma_config_1.default.users.update({
                where: { id: user.id },
                data: { last_login_at: new Date() },
            });
            const JWT_SECRET = process.env.JWT_SECRET;
            if (!JWT_SECRET) {
                res.status(500).json({
                    success: false,
                    message: "Server auth configuration missing.",
                });
                return;
            }
            const jwtPayload = {
                id: user.id,
                username: user.username,
                email: user.email,
                first_name: user.first_name,
                last_name: user.last_name,
                role_id_id: user.role_id,
                department_id: user.department_id,
                role_name: ((_d = user.user_role) === null || _d === void 0 ? void 0 : _d.name) || "",
                signature: user.signature || "",
            };
            const userResponse = Object.assign(Object.assign({}, jwtPayload), { role_id: user.role_id, avatar: user.avatar || null, user_role: user.user_role
                    ? { id: user.user_role.id, name: user.user_role.name }
                    : null });
            const token = jsonwebtoken_1.default.sign(jwtPayload, JWT_SECRET, { expiresIn: "24h" });
            logger_1.default.success(`Login successful for user: ${user.email}`);
            res.json({
                message: "Login successful",
                user: userResponse,
                token,
            });
        }
        catch (error) {
            console.error(error);
            // Prisma connection pool timeout error
            if (error.message &&
                error.message.includes("Timed out fetching a new connection from the connection pool")) {
                res.status(503).json({
                    success: false,
                    message: "Service temporarily unavailable. The server is experiencing high load. Please try again in a few moments.",
                });
            }
            else {
                res.status(500).json({
                    success: false,
                    message: "An unexpected error occurred during login. Please try again.",
                });
            }
        }
    });
}
function getProfile(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a, _b;
        try {
            const userId = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id;
            if (!userId) {
                res.status(401).json({ error: "Unauthorized" });
                return;
            }
            yield (0, userSignature_1.ensureUserSignatureColumn)();
            const user = yield prisma_config_1.default.users.findUnique({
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
            const userTicketsWhere = {
                is_deleted: false,
                OR: [{ assigned_agent_id: userId }, { assigned_by: userId }],
            };
            const userTicketsForStats = yield prisma_config_1.default.tickets.findMany({
                where: userTicketsWhere,
                select: {
                    id: true,
                    ticket_number: true,
                    subject: true,
                    status: true,
                    priority: true,
                    sla_status: true,
                    source: true,
                    created_at: true,
                    updated_at: true,
                    first_response_at: true,
                    resolved_at: true,
                    sla_priority: { select: { priority: true } },
                },
                orderBy: { updated_at: "desc" },
            });
            const totals = userTicketsForStats.length;
            const ActiveTotals = userTicketsForStats.filter((t) => ["new", "open", "in progress"].includes((t.status || "").toLowerCase())).length;
            const resolvedTotals = userTicketsForStats.filter((t) => ["resolved", "closed"].includes((t.status || "").toLowerCase())).length;
            const responseDurationsHours = userTicketsForStats
                .filter((t) => t.first_response_at && t.created_at)
                .map((t) => (new Date(t.first_response_at).getTime() -
                new Date(t.created_at).getTime()) /
                (1000 * 60 * 60))
                .filter((h) => h >= 0);
            const avgResponseHours = responseDurationsHours.length > 0
                ? Number((responseDurationsHours.reduce((sum, h) => sum + h, 0) /
                    responseDurationsHours.length).toFixed(1))
                : 0;
            const slaBreachedCount = userTicketsForStats.filter((t) => (t.sla_status || "").toLowerCase() === "breached").length;
            const slaCompliance = totals > 0 ? Math.round(((totals - slaBreachedCount) / totals) * 100) : 100;
            const statusCounts = {};
            const priorityCounts = {};
            for (const t of userTicketsForStats) {
                const st = t.status || "Unknown";
                statusCounts[st] = (statusCounts[st] || 0) + 1;
                const pr = ((_b = t.sla_priority) === null || _b === void 0 ? void 0 : _b.priority) || t.priority || "Normal";
                priorityCounts[pr] = (priorityCounts[pr] || 0) + 1;
            }
            const recentActivity = userTicketsForStats.slice(0, 6).map((t) => {
                var _a;
                return ({
                    id: t.id,
                    ticket_number: t.ticket_number,
                    subject: t.subject,
                    status: t.status,
                    priority: ((_a = t.sla_priority) === null || _a === void 0 ? void 0 : _a.priority) || t.priority || "Normal",
                    sla_status: t.sla_status,
                    updated_at: t.updated_at,
                    created_at: t.created_at,
                });
            });
            res.json({
                message: "Profile retrieved successfully",
                user: Object.assign(Object.assign({}, user), { total_tickets: totals, active_tickets: ActiveTotals, resolved_tickets: resolvedTotals, avg_response_hours: avgResponseHours, sla_compliance: slaCompliance, activity_stats: {
                        total_tickets: totals,
                        active_tickets: ActiveTotals,
                        resolved_tickets: resolvedTotals,
                        avg_response_hours: avgResponseHours,
                        sla_compliance: slaCompliance,
                        by_status: Object.entries(statusCounts).map(([name, value]) => ({
                            name,
                            value,
                        })),
                        by_priority: Object.entries(priorityCounts).map(([name, value]) => ({
                            name,
                            value,
                        })),
                        recent_activity: recentActivity,
                    } }),
            });
        }
        catch (error) {
            logger_1.default.error(`Get profile error: ${error}`);
            res
                .status(500)
                .json({ error: "Internal server error while fetching profile" });
        }
    });
}
function updateProfile(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a;
        try {
            const userId = (_a = req.user) === null || _a === void 0 ? void 0 : _a.id;
            if (!userId) {
                res.status(401).json({ error: "Unauthorized" });
                return;
            }
            const { first_name, last_name, email, phone, avatar, department_id, signature } = req.body;
            yield (0, userSignature_1.ensureUserSignatureColumn)();
            const existingUser = yield prisma_config_1.default.users.findUnique({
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
                const emailExists = yield prisma_config_1.default.users.findUnique({ where: { email: String(email).trim() } });
                if (emailExists) {
                    res.status(409).json({ error: "User with this email already exists" });
                    return;
                }
            }
            const updateData = {};
            if (first_name !== undefined && String(first_name).trim()) {
                updateData.first_name = String(first_name).trim();
            }
            if (last_name !== undefined && String(last_name).trim()) {
                updateData.last_name = String(last_name).trim();
            }
            if (email !== undefined && String(email).trim()) {
                updateData.email = String(email).trim();
            }
            if (phone !== undefined)
                updateData.phone = phone;
            if (department_id !== undefined && department_id !== "" && !Number.isNaN(Number(department_id))) {
                updateData.department_id = Number(department_id);
            }
            if (signature !== undefined) {
                updateData.signature = yield (0, userSignature_1.processSignatureHtml)(signature, `user-sig-${userId}`, (0, blackbaze_1.buildBackblazeFolder)("user-signature", userId));
            }
            if (req.file) {
                if (existingUser.avatar) {
                    const filePath = existingUser.avatar.replace(`${process.env.BACKBLAZE_BUCKET_URL}/`, "");
                    yield (0, blackbaze_1.deleteFile)(filePath).catch(() => { });
                }
                const fileName = (0, blackbaze_1.buildBackblazeFilePath)("user-avatar", userId, req.file.originalname);
                updateData.avatar = yield (0, blackbaze_1.uploadFile)(req.file.buffer, fileName, req.file.mimetype);
            }
            else if (typeof avatar === "string" && avatar.trim()) {
                updateData.avatar = avatar;
            }
            const updatedUser = yield prisma_config_1.default.users.update({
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
        }
        catch (error) {
            logger_1.default.error(`Update profile error: ${error}`);
            res
                .status(500)
                .json({ error: "Internal server error while updating profile" });
        }
    });
}
function logout(req, res) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a, _b;
        try {
            const userIdentifier = ((_a = req.user) === null || _a === void 0 ? void 0 : _a.email) || ((_b = req.user) === null || _b === void 0 ? void 0 : _b.id) || "unknown";
            logger_1.default.info(`Logout successful for user: ${userIdentifier}`);
            res.json({
                success: true,
                message: "Logout successful",
            });
        }
        catch (error) {
            logger_1.default.error(`Logout error: ${error}`);
            res
                .status(500)
                .json({ error: "Internal server error during logout" });
        }
    });
}
