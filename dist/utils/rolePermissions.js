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
exports.DEFAULT_STANDARD_SECTIONS = exports.ALL_SECTION_KEYS = exports.APP_SECTIONS = void 0;
exports.isAdminRoleName = isAdminRoleName;
exports.isAdminOrHeadSupportRoleName = isAdminOrHeadSupportRoleName;
exports.isPrivilegedRoleName = isPrivilegedRoleName;
exports.getDefaultSectionsForRole = getDefaultSectionsForRole;
exports.getAllRolesWithPermissions = getAllRolesWithPermissions;
exports.getPermissionsForRole = getPermissionsForRole;
exports.saveRolePermissions = saveRolePermissions;
const prisma_config_1 = __importDefault(require("./prisma.config"));
exports.APP_SECTIONS = [
    {
        key: "dashboard",
        label: "Dashboard",
        description: "Main overview, KPI cards, and recent ticket summaries",
        routes: ["/dashboard"],
    },
    {
        key: "tickets",
        label: "Ticket",
        description: "View, create, assign, reply, and manage support tickets",
        routes: ["/tickets", "/tickets/:id"],
    },
    {
        key: "analytics",
        label: "Analytics",
        description: "Advanced analytics, SLA metrics, and agent performance",
        routes: ["/analytics"],
    },
    {
        key: "users",
        label: "Users",
        description: "Manage internal users, agents, and user reports",
        routes: ["/users", "/users/:id"],
    },
    {
        key: "customers",
        label: "Customers",
        description: "Manage customers and view customer ticket reports",
        routes: ["/customers", "/customers/:id"],
    },
    {
        key: "settings",
        label: "Settings",
        description: "Email configuration, micro services, and system settings",
        routes: ["/settings", "/email-configuration", "/system-setting"],
    },
    {
        key: "sla-rules",
        label: "SLA Rules",
        description: "Configure SLA priority targets and business hours",
        routes: ["/sla-rules"],
    },
    {
        key: "roles",
        label: "Roles & Permissions",
        description: "Manage system roles and section access permissions",
        routes: ["/roles"],
    },
    {
        key: "department",
        label: "Department",
        description: "Manage support departments",
        routes: ["/department"],
    },
    {
        key: "support-type",
        label: "Support Type",
        description: "Manage ticket categories and support types",
        routes: ["/support-type"],
    },
    {
        key: "company",
        label: "Company",
        description: "Manage default organization profile and email signature",
        routes: ["/companies"],
    },
    {
        key: "group-by",
        label: "Group By",
        description: "Create purpose-based user groups to send automatic ticket operation emails",
        routes: ["/group-by"],
    },
    {
        key: "suspended-tickets",
        label: "Suspended Tickets",
        description: "View, recover, and permanently delete suspended (Spam) tickets",
        routes: ["/suspended-tickets"],
    },
    {
        key: "deleted-tickets",
        label: "Deleted Tickets",
        description: "View, restore, and permanently delete soft-deleted tickets",
        routes: ["/deleted-tickets"],
    },
];
exports.ALL_SECTION_KEYS = exports.APP_SECTIONS.map((s) => s.key);
exports.DEFAULT_STANDARD_SECTIONS = [
    "dashboard",
    "tickets",
    "analytics",
    "customers",
];
const ROLE_PERMISSION_KEY_PREFIX = "role_permissions_";
function isAdminRoleName(roleName) {
    const normalized = (roleName || "").trim().toLowerCase();
    return normalized.includes("admin");
}
/**
 * Matches Admin and Head Support / Support Head roles for escalated or unassigned ticket alerts.
 */
function isAdminOrHeadSupportRoleName(roleName) {
    const normalized = (roleName || "").trim().toLowerCase();
    if (!normalized)
        return false;
    return (normalized.includes("admin") ||
        normalized.includes("head support") ||
        normalized.includes("support head") ||
        normalized.includes("head of support") ||
        normalized === "head");
}
/**
 * Roles that have full access like Admin by default (Admin, Support Head, Head, HR).
 */
function isPrivilegedRoleName(roleName) {
    const normalized = (roleName || "").trim().toLowerCase();
    if (!normalized)
        return false;
    if (normalized.includes("admin"))
        return true;
    if (normalized === "support head" || normalized.includes("support head") || normalized.includes("head support")) {
        return true;
    }
    if (normalized === "head")
        return true;
    if (normalized === "hr" ||
        normalized === "human resources" ||
        normalized.startsWith("hr ") ||
        normalized.endsWith(" hr")) {
        return true;
    }
    return false;
}
function getDefaultSectionsForRole(roleName) {
    return isPrivilegedRoleName(roleName)
        ? [...exports.ALL_SECTION_KEYS]
        : [...exports.DEFAULT_STANDARD_SECTIONS];
}
function parseSavedPermissions(rawValue) {
    if (!rawValue)
        return null;
    try {
        const parsed = JSON.parse(rawValue);
        if (!Array.isArray(parsed))
            return null;
        const validSet = new Set(exports.ALL_SECTION_KEYS);
        return Array.from(new Set(parsed.filter((item) => typeof item === "string" && validSet.has(item))));
    }
    catch (_a) {
        return null;
    }
}
function getAllRolesWithPermissions() {
    return __awaiter(this, void 0, void 0, function* () {
        const [roles, settingRows] = yield Promise.all([
            prisma_config_1.default.role.findMany({ orderBy: { id: "asc" } }),
            prisma_config_1.default.system_settings.findMany({
                where: {
                    setting_key: {
                        startsWith: ROLE_PERMISSION_KEY_PREFIX,
                    },
                },
            }),
        ]);
        const savedMap = new Map();
        for (const row of settingRows) {
            const idPart = row.setting_key.slice(ROLE_PERMISSION_KEY_PREFIX.length);
            const roleId = Number(idPart);
            if (!Number.isFinite(roleId) || roleId <= 0)
                continue;
            const parsed = parseSavedPermissions(row.setting_value);
            if (parsed !== null) {
                savedMap.set(roleId, parsed);
            }
        }
        return roles.map((role) => {
            const custom = savedMap.get(role.id);
            const isDefaultFull = isPrivilegedRoleName(role.name);
            const permissions = custom !== null && custom !== void 0 ? custom : getDefaultSectionsForRole(role.name);
            return {
                role_id: role.id,
                role_name: role.name,
                is_active: role.is_active === "Y" || role.is_active === "true",
                is_admin: isAdminRoleName(role.name),
                is_default_full_access: isDefaultFull,
                is_customized: custom !== undefined,
                permissions,
            };
        });
    });
}
function getPermissionsForRole(roleId, roleName) {
    return __awaiter(this, void 0, void 0, function* () {
        if (isAdminRoleName(roleName)) {
            return [...exports.ALL_SECTION_KEYS];
        }
        const setting = yield prisma_config_1.default.system_settings.findUnique({
            where: {
                setting_key: `${ROLE_PERMISSION_KEY_PREFIX}${roleId}`,
            },
        });
        const saved = parseSavedPermissions(setting === null || setting === void 0 ? void 0 : setting.setting_value);
        if (saved !== null) {
            return saved;
        }
        return getDefaultSectionsForRole(roleName);
    });
}
function saveRolePermissions(roleId_1, permissions_1) {
    return __awaiter(this, arguments, void 0, function* (roleId, permissions, resetToDefault = false) {
        const role = yield prisma_config_1.default.role.findUnique({ where: { id: roleId } });
        if (!role) {
            throw new Error("Role not found");
        }
        const settingKey = `${ROLE_PERMISSION_KEY_PREFIX}${roleId}`;
        if (resetToDefault) {
            yield prisma_config_1.default.system_settings.deleteMany({
                where: { setting_key: settingKey },
            });
            return {
                role_id: role.id,
                role_name: role.name,
                is_default_full_access: isPrivilegedRoleName(role.name),
                is_customized: false,
                permissions: getDefaultSectionsForRole(role.name),
            };
        }
        const validSet = new Set(exports.ALL_SECTION_KEYS);
        const sanitized = Array.from(new Set((Array.isArray(permissions) ? permissions : []).filter((key) => typeof key === "string" && validSet.has(key))));
        // Prevent locking out Admin from Roles & Permissions
        if (isAdminRoleName(role.name) && !sanitized.includes("roles")) {
            sanitized.push("roles");
        }
        yield prisma_config_1.default.system_settings.upsert({
            where: { setting_key: settingKey },
            create: {
                setting_key: settingKey,
                setting_value: JSON.stringify(sanitized),
                description: `Section permissions for role ${role.name}`,
                data_type: "JSON",
            },
            update: {
                setting_value: JSON.stringify(sanitized),
                description: `Section permissions for role ${role.name}`,
                updated_at: new Date(),
            },
        });
        return {
            role_id: role.id,
            role_name: role.name,
            is_default_full_access: isPrivilegedRoleName(role.name),
            is_customized: true,
            permissions: sanitized,
        };
    });
}
