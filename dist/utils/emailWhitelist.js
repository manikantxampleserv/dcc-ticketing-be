"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.getAllowedEmailSet = getAllowedEmailSet;
exports.normalizeUniqueEmails = normalizeUniqueEmails;
exports.isEmailAllowed = isEmailAllowed;
exports.filterAllowedEmails = filterAllowedEmails;
/**
 * Parses ALLOWED_TICKET_EMAILS from env into a normalized lowercase Set.
 * Returns null when unset/empty.
 */
function getAllowedEmailSet() {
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
function normalizeUniqueEmails(emails) {
    const seen = new Set();
    const result = [];
    for (const entry of emails) {
        if (!entry || typeof entry !== "string")
            continue;
        const normalized = entry.trim().toLowerCase();
        if (!normalized || seen.has(normalized))
            continue;
        seen.add(normalized);
        result.push(normalized);
    }
    return result;
}
/**
 * Returns true if the address is allowed by ALLOWED_TICKET_EMAILS (or if no list is configured).
 */
function isEmailAllowed(email) {
    if (!email || typeof email !== "string")
        return false;
    const normalized = email.trim().toLowerCase();
    if (!normalized)
        return false;
    const allowedSet = getAllowedEmailSet();
    return allowedSet === null || allowedSet.has(normalized);
}
/**
 * Filters candidate emails to unique lowercase addresses allowed by ALLOWED_TICKET_EMAILS.
 */
function filterAllowedEmails(emails) {
    const allowedSet = getAllowedEmailSet();
    const normalizedList = normalizeUniqueEmails(emails);
    if (allowedSet === null) {
        return normalizedList;
    }
    return normalizedList.filter((email) => allowedSet.has(email));
}
