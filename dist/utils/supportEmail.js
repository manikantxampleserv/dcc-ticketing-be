"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OFFICIAL_SUPPORT_EMAIL = void 0;
exports.getInternalMailboxEmailSet = getInternalMailboxEmailSet;
exports.getOfficialSupportEmail = getOfficialSupportEmail;
exports.getOfficialReplyToEmail = getOfficialReplyToEmail;
exports.stripInternalMailboxEmails = stripInternalMailboxEmails;
exports.sanitizeCustomerFacingEmailContent = sanitizeCustomerFacingEmailContent;
exports.OFFICIAL_SUPPORT_EMAIL = "sapsupport@doubleclick.co.tz";
/**
 * Resolves the internal ticketing mailbox addresses (e.g. SMTP auth username
 * such as `ticketing@doubleclick.co.tz`) that customers must never see or
 * receive emails from.
 */
function getInternalMailboxEmailSet(dbUsername) {
    const official = resolvePrimaryConfiguredOfficialEmail();
    const candidates = [
        process.env.SMTP_USERNAME,
        dbUsername,
        "ticketing@doubleclick.co.tz",
    ];
    const internalSet = new Set();
    for (const candidate of candidates) {
        const email = (candidate || "").trim().toLowerCase();
        if (email && email.includes("@") && email !== official) {
            internalSet.add(email);
        }
    }
    return internalSet;
}
function resolvePrimaryConfiguredOfficialEmail() {
    var _a;
    const envFrom = (process.env.SMTP_FROM_EMAIL || "").trim().toLowerCase();
    const envSap = (_a = (process.env.SAP_SUPPORT_EMAIL || "")
        .split(",")[0]) === null || _a === void 0 ? void 0 : _a.trim().toLowerCase();
    if (envFrom && envFrom.includes("@") && envFrom !== "ticketing@doubleclick.co.tz") {
        return envFrom;
    }
    if (envSap && envSap.includes("@") && envSap !== "ticketing@doubleclick.co.tz") {
        return envSap;
    }
    return exports.OFFICIAL_SUPPORT_EMAIL;
}
/**
 * Returns the official customer-facing support sender address.
 * Never falls back to internal SMTP login mailboxes (such as ticketing@doubleclick.co.tz).
 */
function getOfficialSupportEmail(options) {
    var _a, _b, _c;
    const internalSet = getInternalMailboxEmailSet(options === null || options === void 0 ? void 0 : options.dbUsername);
    const envFrom = ((_b = (_a = options === null || options === void 0 ? void 0 : options.envFromEmail) !== null && _a !== void 0 ? _a : process.env.SMTP_FROM_EMAIL) !== null && _b !== void 0 ? _b : "")
        .trim()
        .toLowerCase();
    const envSap = (_c = (process.env.SAP_SUPPORT_EMAIL || "")
        .split(",")[0]) === null || _c === void 0 ? void 0 : _c.trim().toLowerCase();
    const dbFrom = ((options === null || options === void 0 ? void 0 : options.dbFromEmail) || "").trim().toLowerCase();
    for (const candidate of [envFrom, envSap, dbFrom, exports.OFFICIAL_SUPPORT_EMAIL]) {
        if (candidate && candidate.includes("@") && !internalSet.has(candidate)) {
            return candidate;
        }
    }
    return exports.OFFICIAL_SUPPORT_EMAIL;
}
/**
 * Returns the official Reply-To address, never exposing internal SMTP login mailboxes.
 */
function getOfficialReplyToEmail(options) {
    var _a, _b;
    const internalSet = getInternalMailboxEmailSet(options === null || options === void 0 ? void 0 : options.dbUsername);
    const envReply = ((_b = (_a = options === null || options === void 0 ? void 0 : options.envReplyTo) !== null && _a !== void 0 ? _a : process.env.SMTP_REPLY_TO) !== null && _b !== void 0 ? _b : "")
        .trim()
        .toLowerCase();
    if (envReply && envReply.includes("@") && !internalSet.has(envReply)) {
        return envReply;
    }
    return ((options === null || options === void 0 ? void 0 : options.fromEmail) ||
        getOfficialSupportEmail({ dbUsername: options === null || options === void 0 ? void 0 : options.dbUsername }));
}
/**
 * Removes internal ticketing mailbox addresses from a recipient/CC list.
 */
function stripInternalMailboxEmails(emails, dbUsername) {
    const internalSet = getInternalMailboxEmailSet(dbUsername);
    if (internalSet.size === 0)
        return emails;
    return emails.filter((e) => !internalSet.has((e || "").trim().toLowerCase()));
}
/**
 * Replaces any occurrence of internal ticketing mailbox addresses in customer-facing
 * HTML or text (e.g. quoted reply headers like `On ... <ticketing@doubleclick.co.tz> wrote:`)
 * with the official support email address.
 */
function sanitizeCustomerFacingEmailContent(content, dbUsername) {
    if (!content)
        return content;
    const internalSet = getInternalMailboxEmailSet(dbUsername);
    if (internalSet.size === 0)
        return content;
    const official = getOfficialSupportEmail({ dbUsername });
    let sanitized = content;
    for (const internalEmail of internalSet) {
        const escaped = internalEmail.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        sanitized = sanitized.replace(new RegExp(escaped, "gi"), official);
    }
    return sanitized;
}
