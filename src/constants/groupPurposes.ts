export type GroupPurposeKey =
  | "ticket_created"
  | "ticket_assigned"
  | "ticket_comment_added"
  | "customer_reply_received"
  | "ticket_status_changed"
  | "ticket_priority_changed"
  | "ticket_resolved"
  | "ticket_closed"
  | "ticket_reopened"
  | "ticket_merged"
  | "sla_warning"
  | "sla_breached"
  | "customer_feedback"
  | "ticket_cc_updated"
  | "ticket_attachment_added"
  | "ticket_deleted";

export interface GroupPurposeDefinition {
  key: GroupPurposeKey;
  label: string;
  description: string;
  category: "Ticket Lifecycle" | "Communication" | "SLA & Escalation" | "Administration";
  accentColor: string;
  badgeLabel: string;
  badgeBg: string;
  badgeColor: string;
  badgeBorder: string;
}

export const GROUP_BY_PURPOSES: GroupPurposeDefinition[] = [
  {
    key: "ticket_created",
    label: "Ticket Created",
    description: "Send email to all users in this group whenever a new ticket is created (portal or inbound email).",
    category: "Ticket Lifecycle",
    accentColor: "#2563eb",
    badgeLabel: "NEW TICKET",
    badgeBg: "#dbeafe",
    badgeColor: "#1d4ed8",
    badgeBorder: "#bfdbfe",
  },
  {
    key: "ticket_assigned",
    label: "Ticket Assigned / Reassigned",
    description: "Send email to all users in this group whenever a ticket is allocated or reassigned to an agent.",
    category: "Ticket Lifecycle",
    accentColor: "#4f46e5",
    badgeLabel: "ASSIGNED",
    badgeBg: "#e0e7ff",
    badgeColor: "#4338ca",
    badgeBorder: "#c7d2fe",
  },
  {
    key: "customer_reply_received",
    label: "Customer Reply Received",
    description: "Send email to all users in this group whenever a customer replies to an existing ticket via email.",
    category: "Communication",
    accentColor: "#0284c7",
    badgeLabel: "CUSTOMER REPLY",
    badgeBg: "#e0f2fe",
    badgeColor: "#0369a1",
    badgeBorder: "#bae6fd",
  },
  {
    key: "ticket_comment_added",
    label: "Agent Reply / Comment Added",
    description: "Send email to all users in this group whenever an agent posts a public reply or internal note on a ticket.",
    category: "Communication",
    accentColor: "#0d9488",
    badgeLabel: "NEW COMMENT",
    badgeBg: "#ccfbf1",
    badgeColor: "#0f766e",
    badgeBorder: "#99f6e4",
  },
  {
    key: "ticket_status_changed",
    label: "Ticket Status Changed",
    description: "Send email to all users in this group whenever a ticket changes status.",
    category: "Ticket Lifecycle",
    accentColor: "#2563eb",
    badgeLabel: "STATUS UPDATED",
    badgeBg: "#dbeafe",
    badgeColor: "#1d4ed8",
    badgeBorder: "#bfdbfe",
  },
  {
    key: "ticket_priority_changed",
    label: "Ticket Priority Changed",
    description: "Send email to all users in this group whenever a ticket priority is updated.",
    category: "Ticket Lifecycle",
    accentColor: "#ea580c",
    badgeLabel: "PRIORITY UPDATED",
    badgeBg: "#ffedd5",
    badgeColor: "#c2410c",
    badgeBorder: "#fed7aa",
  },
  {
    key: "ticket_resolved",
    label: "Ticket Resolved",
    description: "Send email to all users in this group whenever a ticket is marked as Resolved.",
    category: "Ticket Lifecycle",
    accentColor: "#16a34a",
    badgeLabel: "RESOLVED",
    badgeBg: "#dcfce7",
    badgeColor: "#15803d",
    badgeBorder: "#bbf7d0",
  },
  {
    key: "ticket_closed",
    label: "Ticket Closed",
    description: "Send email to all users in this group whenever a ticket is Closed.",
    category: "Ticket Lifecycle",
    accentColor: "#475569",
    badgeLabel: "CLOSED",
    badgeBg: "#f1f5f9",
    badgeColor: "#334155",
    badgeBorder: "#cbd5e1",
  },
  {
    key: "ticket_reopened",
    label: "Ticket Reopened",
    description: "Send email to all users in this group whenever a resolved or closed ticket is reopened.",
    category: "Ticket Lifecycle",
    accentColor: "#d97706",
    badgeLabel: "REOPENED",
    badgeBg: "#fef3c7",
    badgeColor: "#b45309",
    badgeBorder: "#fde68a",
  },
  {
    key: "ticket_merged",
    label: "Ticket Merged",
    description: "Send email to all users in this group whenever a ticket is merged into another parent ticket.",
    category: "Ticket Lifecycle",
    accentColor: "#7c3aed",
    badgeLabel: "MERGED",
    badgeBg: "#ede9fe",
    badgeColor: "#6d28d9",
    badgeBorder: "#ddd6fe",
  },
  {
    key: "sla_warning",
    label: "SLA Warning (Due Soon)",
    description: "Send email to all users in this group when a ticket is approaching its SLA deadline.",
    category: "SLA & Escalation",
    accentColor: "#d97706",
    badgeLabel: "SLA WARNING",
    badgeBg: "#fef3c7",
    badgeColor: "#b45309",
    badgeBorder: "#fde68a",
  },
  {
    key: "sla_breached",
    label: "SLA Breached",
    description: "Send email to all users in this group immediately when a ticket breaches its SLA target.",
    category: "SLA & Escalation",
    accentColor: "#dc2626",
    badgeLabel: "SLA BREACHED",
    badgeBg: "#fee2e2",
    badgeColor: "#b91c1c",
    badgeBorder: "#fecaca",
  },
  {
    key: "customer_feedback",
    label: "Customer Feedback Received",
    description: "Send email to all users in this group when a customer submits satisfaction feedback.",
    category: "Communication",
    accentColor: "#059669",
    badgeLabel: "FEEDBACK",
    badgeBg: "#d1fae5",
    badgeColor: "#047857",
    badgeBorder: "#a7f3d0",
  },
  {
    key: "ticket_cc_updated",
    label: "Ticket CC Updated",
    description: "Send email to all users in this group when CC recipients are added to or removed from a ticket.",
    category: "Administration",
    accentColor: "#2563eb",
    badgeLabel: "CC UPDATED",
    badgeBg: "#dbeafe",
    badgeColor: "#1d4ed8",
    badgeBorder: "#bfdbfe",
  },
  {
    key: "ticket_attachment_added",
    label: "Ticket Attachment Uploaded",
    description: "Send email to all users in this group when an attachment is uploaded to a ticket.",
    category: "Administration",
    accentColor: "#4f46e5",
    badgeLabel: "ATTACHMENT ADDED",
    badgeBg: "#e0e7ff",
    badgeColor: "#4338ca",
    badgeBorder: "#c7d2fe",
  },
  {
    key: "ticket_deleted",
    label: "Ticket Deleted",
    description: "Send email to all users in this group whenever a ticket is deleted.",
    category: "Administration",
    accentColor: "#dc2626",
    badgeLabel: "TICKET DELETED",
    badgeBg: "#fee2e2",
    badgeColor: "#b91c1c",
    badgeBorder: "#fecaca",
  },
];

const PURPOSE_MAP = new Map<string, GroupPurposeDefinition>(
  GROUP_BY_PURPOSES.map((p) => [p.key, p]),
);

export const VALID_GROUP_PURPOSES = new Set<string>(
  GROUP_BY_PURPOSES.map((p) => p.key),
);

export function getGroupPurposeDefinition(
  purpose?: string | null,
): GroupPurposeDefinition | undefined {
  if (!purpose) return undefined;
  return PURPOSE_MAP.get(purpose.trim());
}
