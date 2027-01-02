export const OFFICIAL_SUPPORT_EMAIL = "sapsupport@doubleclick.co.tz";

/**
 * Resolves the internal ticketing mailbox addresses (e.g. SMTP auth username
 * such as `ticketing@doubleclick.co.tz`) that customers must never see or
 * receive emails from.
 */
export function getInternalMailboxEmailSet(
  dbUsername?: string | null,
): Set<string> {
  const official = resolvePrimaryConfiguredOfficialEmail();
  const candidates = [
    process.env.SMTP_USERNAME,
    dbUsername,
    "ticketing@doubleclick.co.tz",
  ];

  const internalSet = new Set<string>();
  for (const candidate of candidates) {
    const email = (candidate || "").trim().toLowerCase();
    if (email && email.includes("@") && email !== official) {
      internalSet.add(email);
    }
  }
  return internalSet;
}

function resolvePrimaryConfiguredOfficialEmail(): string {
  const envFrom = (process.env.SMTP_FROM_EMAIL || "").trim().toLowerCase();
  const envSap = (process.env.SAP_SUPPORT_EMAIL || "")
    .split(",")[0]
    ?.trim()
    .toLowerCase();
  if (envFrom && envFrom.includes("@") && envFrom !== "ticketing@doubleclick.co.tz") {
    return envFrom;
  }
  if (envSap && envSap.includes("@") && envSap !== "ticketing@doubleclick.co.tz") {
    return envSap;
  }
  return OFFICIAL_SUPPORT_EMAIL;
}

/**
 * Returns the official customer-facing support sender address.
 * Never falls back to internal SMTP login mailboxes (such as ticketing@doubleclick.co.tz).
 */
export function getOfficialSupportEmail(options?: {
  envFromEmail?: string | null;
  dbFromEmail?: string | null;
  dbUsername?: string | null;
}): string {
  const internalSet = getInternalMailboxEmailSet(options?.dbUsername);
  const envFrom = (
    options?.envFromEmail ??
    process.env.SMTP_FROM_EMAIL ??
    ""
  )
    .trim()
    .toLowerCase();
  const envSap = (process.env.SAP_SUPPORT_EMAIL || "")
    .split(",")[0]
    ?.trim()
    .toLowerCase();
  const dbFrom = (options?.dbFromEmail || "").trim().toLowerCase();

  for (const candidate of [envFrom, envSap, dbFrom, OFFICIAL_SUPPORT_EMAIL]) {
    if (candidate && candidate.includes("@") && !internalSet.has(candidate)) {
      return candidate;
    }
  }

  return OFFICIAL_SUPPORT_EMAIL;
}

/**
 * Returns the official Reply-To address, never exposing internal SMTP login mailboxes.
 */
export function getOfficialReplyToEmail(options?: {
  envReplyTo?: string | null;
  fromEmail?: string | null;
  dbUsername?: string | null;
}): string {
  const internalSet = getInternalMailboxEmailSet(options?.dbUsername);
  const envReply = (options?.envReplyTo ?? process.env.SMTP_REPLY_TO ?? "")
    .trim()
    .toLowerCase();
  if (envReply && envReply.includes("@") && !internalSet.has(envReply)) {
    return envReply;
  }
  return (
    options?.fromEmail ||
    getOfficialSupportEmail({ dbUsername: options?.dbUsername })
  );
}

/**
 * Removes internal ticketing mailbox addresses from a recipient/CC list.
 */
export function stripInternalMailboxEmails(
  emails: string[],
  dbUsername?: string | null,
): string[] {
  const internalSet = getInternalMailboxEmailSet(dbUsername);
  if (internalSet.size === 0) return emails;
  return emails.filter((e) => !internalSet.has((e || "").trim().toLowerCase()));
}

/**
 * Replaces any occurrence of internal ticketing mailbox addresses in customer-facing
 * HTML or text (e.g. quoted reply headers like `On ... <ticketing@doubleclick.co.tz> wrote:`)
 * with the official support email address.
 */
export function sanitizeCustomerFacingEmailContent(
  content: string,
  dbUsername?: string | null,
): string {
  if (!content) return content;
  const internalSet = getInternalMailboxEmailSet(dbUsername);
  if (internalSet.size === 0) return content;
  const official = getOfficialSupportEmail({ dbUsername });
  let sanitized = content;
  for (const internalEmail of internalSet) {
    const escaped = internalEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    sanitized = sanitized.replace(new RegExp(escaped, "gi"), official);
  }
  return sanitized;
}
