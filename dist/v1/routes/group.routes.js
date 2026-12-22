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
const express_1 = require("express");
const auth_1 = require("../../middlewares/auth");
const prisma_config_1 = __importDefault(require("../../utils/prisma.config"));
const rolePermissions_1 = require("../../utils/rolePermissions");
const group_controller_1 = require("../controllers/group.controller");
const router = (0, express_1.Router)();
function requireGroupByAccess(req, res, next) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a, _b;
        if (!((_a = req.user) === null || _a === void 0 ? void 0 : _a.id)) {
            res.status(401).json({ success: false, error: "authentication_required" });
            return;
        }
        try {
            const dbUser = yield prisma_config_1.default.users.findUnique({
                where: { id: req.user.id },
                select: {
                    role_id: true,
                    user_role: { select: { name: true } },
                },
            });
            const roleName = ((_b = dbUser === null || dbUser === void 0 ? void 0 : dbUser.user_role) === null || _b === void 0 ? void 0 : _b.name) || "";
            if ((0, rolePermissions_1.isPrivilegedRoleName)(roleName)) {
                next();
                return;
            }
            const permissions = dbUser
                ? yield (0, rolePermissions_1.getPermissionsForRole)(dbUser.role_id, roleName)
                : [];
            if (permissions.includes("group-by")) {
                next();
                return;
            }
            res.status(403).json({
                success: false,
                error: "access_denied",
                message: "You do not have permission to manage Group By groups",
            });
        }
        catch (err) {
            res.status(500).json({
                success: false,
                error: (err === null || err === void 0 ? void 0 : err.message) || "Failed to verify permissions",
            });
        }
    });
}
router.get("/groups/purposes", auth_1.authenticateToken, group_controller_1.groupController.getGroupPurposes);
router.get("/groups", auth_1.authenticateToken, requireGroupByAccess, group_controller_1.groupController.getAllGroups);
router.get("/groups/:id", auth_1.authenticateToken, requireGroupByAccess, group_controller_1.groupController.getGroupById);
router.post("/groups", auth_1.authenticateToken, requireGroupByAccess, group_controller_1.groupController.createGroup);
router.put("/groups/:id", auth_1.authenticateToken, requireGroupByAccess, group_controller_1.groupController.updateGroup);
router.delete("/groups/:id", auth_1.authenticateToken, requireGroupByAccess, group_controller_1.groupController.deleteGroup);
router.delete("/groups", auth_1.authenticateToken, requireGroupByAccess, group_controller_1.groupController.deleteGroup);
exports.default = router;
