export const SPAM_TAG = "Spam";
export const MAX_TICKET_TAGS_LENGTH = 500;

/**
 * Parses a ticket's `tags` field (array, JSON array string, or comma-separated string)
 * into a deduplicated array of trimmed non-empty tag strings.
 */
export function parseTicketTagList(tags: unknown): string[] {
  if (!tags) return [];

  let rawItems: unknown[] = [];
  if (Array.isArray(tags)) {
    rawItems = tags;
  } else if (typeof tags === "string") {
    const trimmed = tags.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        rawItems = parsed;
      } else {
        rawItems = trimmed.split(",");
      }
    } catch {
      rawItems = trimmed.split(",");
    }
  } else {
    return [];
  }

  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of rawItems) {
    const value = String(item ?? "").trim();
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

/**
 * Returns true if `tags` contains `targetTag` (case-insensitive).
 */
export function hasTicketTag(tags: unknown, targetTag: string): boolean {
  const normalizedTarget = (targetTag || "").trim().toLowerCase();
  if (!normalizedTarget) return false;
  return parseTicketTagList(tags).some(
    (tag) => tag.toLowerCase() === normalizedTarget,
  );
}

/**
 * Convenience check for the `"Spam"` origin tag.
 */
export function hasSpamTag(tags: unknown): boolean {
  return hasTicketTag(tags, SPAM_TAG);
}

/**
 * Appends `tagToAdd` to an existing ticket `tags` value if not already present,
 * serialized as a comma-separated string within the DB column limit.
 */
export function appendTicketTag(
  existingTags: unknown,
  tagToAdd: string,
): string {
  const cleanTag = (tagToAdd || "").trim();
  const list = parseTicketTagList(existingTags);

  if (
    cleanTag &&
    !list.some((existing) => existing.toLowerCase() === cleanTag.toLowerCase())
  ) {
    list.push(cleanTag);
  }

  const joined = list.join(",");
  if (joined.length <= MAX_TICKET_TAGS_LENGTH) {
    return joined;
  }

  // Keep existing tags that fit while guaranteeing cleanTag is preserved
  const preserved: string[] = cleanTag ? [cleanTag] : [];
  let length = preserved.join(",").length;
  for (const tag of list) {
    if (cleanTag && tag.toLowerCase() === cleanTag.toLowerCase()) continue;
    const nextLength = length === 0 ? tag.length : length + 1 + tag.length;
    if (nextLength > MAX_TICKET_TAGS_LENGTH) break;
    preserved.unshift(tag);
    length = nextLength;
  }
  return preserved.join(",").slice(0, MAX_TICKET_TAGS_LENGTH);
}

/**
 * Removes `tagToRemove` (case-insensitive) from an existing ticket `tags` value.
 * Returns null when no tags remain.
 */
export function removeTicketTag(
  existingTags: unknown,
  tagToRemove: string,
): string | null {
  const target = (tagToRemove || "").trim().toLowerCase();
  const filtered = parseTicketTagList(existingTags).filter(
    (tag) => tag.toLowerCase() !== target,
  );
  return filtered.length > 0 ? filtered.join(",") : null;
}

/**
 * Returns true if a ticket is flagged as Spam via `isSpam === "Y"` or legacy `"Spam"` tag.
 */
export function isSpamFlagged(ticket?: {
  isSpam?: string | null;
  tags?: unknown;
} | null): boolean {
  if (!ticket) return false;
  if (String(ticket.isSpam || "").trim().toUpperCase() === "Y") return true;
  return hasSpamTag(ticket.tags);
}
