import prisma from "./prisma.config";

export interface AppSectionDefinition {
  key: string;
  label: string;
  description: string;
  routes: string[];
}

export const APP_SECTIONS: AppSectionDefinition[] = [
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

export const ALL_SECTION_KEYS = APP_SECTIONS.map((s) => s.key);

export const DEFAULT_STANDARD_SECTIONS = [
  "dashboard",
  "tickets",
  "analytics",
  "customers",
];

const ROLE_PERMISSION_KEY_PREFIX = "role_permissions_";

export function isAdminRoleName(roleName?: string | null): boolean {
  const normalized = (roleName || "").trim().toLowerCase();
  return normalized.includes("admin");
}

/**
 * Matches Admin and Head Support / Support Head roles for escalated or unassigned ticket alerts.
 */
export function isAdminOrHeadSupportRoleName(roleName?: string | null): boolean {
  const normalized = (roleName || "").trim().toLowerCase();
  if (!normalized) return false;
  return (
    normalized.includes("admin") ||
    normalized.includes("head support") ||
    normalized.includes("support head") ||
    normalized.includes("head of support") ||
    normalized === "head"
  );
}

/**
 * Roles that have full access like Admin by default (Admin, Support Head, Head, HR).
 */
export function isPrivilegedRoleName(roleName?: string | null): boolean {
  const normalized = (roleName || "").trim().toLowerCase();
  if (!normalized) return false;
  if (normalized.includes("admin")) return true;
  if (normalized === "support head" || normalized.includes("support head") || normalized.includes("head support")) {
    return true;
  }
  if (normalized === "head") return true;
  if (
    normalized === "hr" ||
    normalized === "human resources" ||
    normalized.startsWith("hr ") ||
    normalized.endsWith(" hr")
  ) {
    return true;
  }
  return false;
}

export function getDefaultSectionsForRole(roleName?: string | null): string[] {
  return isPrivilegedRoleName(roleName)
    ? [...ALL_SECTION_KEYS]
    : [...DEFAULT_STANDARD_SECTIONS];
}

function parseSavedPermissions(rawValue?: string | null): string[] | null {
  if (!rawValue) return null;
  try {
    const parsed = JSON.parse(rawValue);
    if (!Array.isArray(parsed)) return null;
    const validSet = new Set(ALL_SECTION_KEYS);
    return Array.from(
      new Set(parsed.filter((item): item is string => typeof item === "string" && validSet.has(item))),
    );
  } catch {
    return null;
  }
}

export async function getAllRolesWithPermissions() {
  const [roles, settingRows] = await Promise.all([
    prisma.role.findMany({ orderBy: { id: "asc" } }),
    prisma.system_settings.findMany({
      where: {
        setting_key: {
          startsWith: ROLE_PERMISSION_KEY_PREFIX,
        },
      },
    }),
  ]);

  const savedMap = new Map<number, string[]>();
  for (const row of settingRows) {
    const idPart = row.setting_key.slice(ROLE_PERMISSION_KEY_PREFIX.length);
    const roleId = Number(idPart);
    if (!Number.isFinite(roleId) || roleId <= 0) continue;
    const parsed = parseSavedPermissions(row.setting_value);
    if (parsed !== null) {
      savedMap.set(roleId, parsed);
    }
  }

  return roles.map((role) => {
    const custom = savedMap.get(role.id);
    const isDefaultFull = isPrivilegedRoleName(role.name);
    const permissions = custom ?? getDefaultSectionsForRole(role.name);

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
}

export async function getPermissionsForRole(
  roleId: number,
  roleName?: string | null,
): Promise<string[]> {
  if (isAdminRoleName(roleName)) {
    return [...ALL_SECTION_KEYS];
  }

  const setting = await prisma.system_settings.findUnique({
    where: {
      setting_key: `${ROLE_PERMISSION_KEY_PREFIX}${roleId}`,
    },
  });

  const saved = parseSavedPermissions(setting?.setting_value);
  if (saved !== null) {
    return saved;
  }

  return getDefaultSectionsForRole(roleName);
}

export async function saveRolePermissions(
  roleId: number,
  permissions?: string[],
  resetToDefault = false,
) {
  const role = await prisma.role.findUnique({ where: { id: roleId } });
  if (!role) {
    throw new Error("Role not found");
  }

  const settingKey = `${ROLE_PERMISSION_KEY_PREFIX}${roleId}`;

  if (resetToDefault) {
    await prisma.system_settings.deleteMany({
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

  const validSet = new Set(ALL_SECTION_KEYS);
  const sanitized = Array.from(
    new Set(
      (Array.isArray(permissions) ? permissions : []).filter(
        (key): key is string => typeof key === "string" && validSet.has(key),
      ),
    ),
  );

  // Prevent locking out Admin from Roles & Permissions
  if (isAdminRoleName(role.name) && !sanitized.includes("roles")) {
    sanitized.push("roles");
  }

  await prisma.system_settings.upsert({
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
}
