/**
 * Parses ALLOWED_TICKET_EMAILS from env into a normalized lowercase Set.
 * Returns null when unset/empty.
 */
export function getAllowedEmailSet(): Set<string> | null {
  const raw = process.env.ALLOWED_TICKET_EMAILS;
  if (!raw || !raw.trim()) {
    return null;
  }

  const emails = raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);

  return emails.length > 0 ? new Set(emails) : null;
}

/**
 * Normalizes and deduplicates email addresses without whitelist filtering.
 */
export function normalizeUniqueEmails(
  emails: Array<string | null | undefined>,
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const entry of emails) {
    if (!entry || typeof entry !== "string") continue;
    const normalized = entry.trim().toLowerCase();
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }

  return result;
}

/**
 * Returns true if the address is allowed by ALLOWED_TICKET_EMAILS (or if no list is configured).
 */
export function isEmailAllowed(email?: string | null): boolean {
  if (!email || typeof email !== "string") return false;
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;

  const allowedSet = getAllowedEmailSet();
  return allowedSet === null || allowedSet.has(normalized);
}

/**
 * Filters candidate emails to unique lowercase addresses allowed by ALLOWED_TICKET_EMAILS.
 */
export function filterAllowedEmails(
  emails: Array<string | null | undefined>,
): string[] {
  const allowedSet = getAllowedEmailSet();
  const normalizedList = normalizeUniqueEmails(emails);
  if (allowedSet === null) {
    return normalizedList;
  }
  return normalizedList.filter((email) => allowedSet.has(email));
}
