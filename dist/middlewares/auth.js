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
exports.requireDeletedTicketsAccess = exports.requireSuspendedTicketsAccess = void 0;
exports.authenticateToken = authenticateToken;
exports.authorizeRoles = authorizeRoles;
exports.authorizeDepartment = authorizeDepartment;
exports.requireAdmin = requireAdmin;
exports.authorizeSectionOrAdmin = authorizeSectionOrAdmin;
exports.requireManagerOrAdmin = requireManagerOrAdmin;
exports.requireSelfOrAdmin = requireSelfOrAdmin;
const jsonwebtoken_1 = __importDefault(require("jsonwebtoken"));
const prisma_config_1 = __importDefault(require("../utils/prisma.config"));
const rolePermissions_1 = require("../utils/rolePermissions");
function authenticateToken(req, res, next) {
    const authHeader = req.headers["authorization"];
    const token = authHeader && authHeader.split(" ")[1];
    if (!token) {
        res.status(401).json({ error: "access_token_missing" });
        return;
    }
    const JWT_SECRET = process.env.JWT_SECRET;
    if (!JWT_SECRET) {
        res.status(500).json({ error: "jwt_secret_not_configured" });
        return;
    }
    try {
        const decoded = jsonwebtoken_1.default.verify(token, JWT_SECRET);
        req.user = decoded;
        next();
    }
    catch (err) {
        if (err instanceof jsonwebtoken_1.default.TokenExpiredError) {
            res.status(401).json({ error: "token_expired" });
        }
        else if (err instanceof jsonwebtoken_1.default.JsonWebTokenError) {
            res.status(401).json({ error: "invalid_token" });
        }
        else {
            res.status(401).json({ error: "token_verification_failed" });
        }
    }
}
function getEffectiveRoleName(user) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a;
        if (!user.id)
            return "";
        try {
            const dbUser = yield prisma_config_1.default.users.findUnique({
                where: { id: Number(user.id) },
                select: { is_active: true, user_role: { select: { name: true } } },
            });
            if (!dbUser || dbUser.is_active === false) {
                return "";
            }
            return (((_a = dbUser.user_role) === null || _a === void 0 ? void 0 : _a.name) || "").trim();
        }
        catch (_b) {
            return "";
        }
    });
}
function authorizeRoles(...allowedRoles) {
    return (req, res, next) => __awaiter(this, void 0, void 0, function* () {
        if (!req.user) {
            res.status(401).json({ error: "authentication_required" });
            return;
        }
        const roleName = (yield getEffectiveRoleName(req.user)).toLowerCase();
        const isAllowed = allowedRoles.some((allowed) => {
            const target = allowed.toLowerCase();
            return (roleName === target ||
                (target === "admin" && (0, rolePermissions_1.isPrivilegedRoleName)(roleName)));
        });
        if (!isAllowed) {
            res.status(403).json({
                success: false,
                error: "access_denied",
                message: `Only ${allowedRoles.join(" or ")} can perform this action`,
            });
            return;
        }
        next();
    });
}
function authorizeDepartment(...allowedDepartments) {
    return (req, res, next) => {
        if (!req.user) {
            res.status(401).json({ error: "authentication_required" });
            return;
        }
        if (!req.user.department ||
            !allowedDepartments.includes(req.user.department)) {
            res.status(403).json({
                error: "access_denied",
                message: `required_department: ${allowedDepartments.join(" or ")}`,
            });
            return;
        }
        next();
    };
}
function requireAdmin(req, res, next) {
    return __awaiter(this, void 0, void 0, function* () {
        yield authorizeRoles("admin")(req, res, next);
    });
}
function authorizeSectionOrAdmin(sectionKey) {
    return (req, res, next) => __awaiter(this, void 0, void 0, function* () {
        var _a, _b;
        if (!((_a = req.user) === null || _a === void 0 ? void 0 : _a.id)) {
            res.status(401).json({ error: "authentication_required" });
            return;
        }
        try {
            const dbUser = yield prisma_config_1.default.users.findUnique({
                where: { id: Number(req.user.id) },
                select: {
                    is_active: true,
                    role_id: true,
                    user_role: { select: { name: true } },
                },
            });
            if (!dbUser || dbUser.is_active === false) {
                res.status(403).json({
                    success: false,
                    error: "access_denied",
                    message: "Active account required",
                });
                return;
            }
            const roleName = (((_b = dbUser.user_role) === null || _b === void 0 ? void 0 : _b.name) || "").trim();
            if ((0, rolePermissions_1.isPrivilegedRoleName)(roleName)) {
                next();
                return;
            }
            const permissions = yield (0, rolePermissions_1.getPermissionsForRole)(dbUser.role_id, roleName);
            if (permissions.includes(sectionKey)) {
                next();
                return;
            }
            res.status(403).json({
                success: false,
                error: "access_denied",
                message: `You do not have permission to access ${sectionKey}`,
            });
        }
        catch (_c) {
            res.status(500).json({ error: "permission_check_failed" });
        }
    });
}
exports.requireSuspendedTicketsAccess = authorizeSectionOrAdmin("suspended-tickets");
exports.requireDeletedTicketsAccess = authorizeSectionOrAdmin("deleted-tickets");
function requireManagerOrAdmin(req, res, next) {
    return __awaiter(this, void 0, void 0, function* () {
        yield authorizeRoles("manager", "admin")(req, res, next);
    });
}
function requireSelfOrAdmin(req, res, next) {
    return __awaiter(this, void 0, void 0, function* () {
        if (!req.user) {
            res.status(401).json({ error: "authentication_required" });
            return;
        }
        const targetUserId = parseInt(req.params.id);
        const isOwnProfile = req.user.id === targetUserId;
        const roleLower = (yield getEffectiveRoleName(req.user)).toLowerCase();
        const isAdmin = (0, rolePermissions_1.isPrivilegedRoleName)(roleLower);
        if (!isOwnProfile && !isAdmin) {
            res.status(403).json({
                error: "access_denied",
                message: "you_can_only_access_your_own_profile_or_must_be_admin",
            });
            return;
        }
        next();
    });
}
