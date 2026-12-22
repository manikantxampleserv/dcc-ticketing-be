"use strict";
/**
 * Helpers for cleaning email reply bodies and notification previews so
 * quoted email attribution headers (e.g. "On Tue, Dec 22, 2026 at 3:16 PM Name wrote:")
 * never leak sender names or timestamps into notification text or comment summaries.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.stripQuotedPlainText = stripQuotedPlainText;
exports.stripHtmlForPreview = stripHtmlForPreview;
const QUOTE_DATE_PREFIX = "(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|\\d{1,2}[\\/.-]\\d{1,2}[\\/.-]\\d{2,4}|\\d{4}[\\/.-]\\d{1,2}[\\/.-]\\d{1,2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?\\s+\\d{1,2}|\\d{1,2}\\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\\.?)";
const INLINE_ON_WROTE_PATTERN = new RegExp(`(?:^|[\\s\\n\\r])On\\s+${QUOTE_DATE_PREFIX}[\\s\\S]{0,260}?\\bwrote:\\s*(?:[\\s\\S]*)?$`, "i");
const MULTILINE_QUOTE_HEADER_PATTERNS = [
    INLINE_ON_WROTE_PATTERN,
    /(?:^|[\s\n\r])-{2,}\s*(?:Original Message|Forwarded message)\s*-{2,}[\s\S]*$/i,
    /(?:^|\n)\s*_{6,}[\s\S]*$/,
    /(?:^|\n)\s*From:\s+[\s\S]{3,180}?(?:Sent|Date):\s+[\s\S]*$/i,
    /(?:^|[\s\n\r])From:\s+\S+@\S+[\s\S]{0,180}?(?:Sent|Date):\s+[\s\S]*$/i,
];
/**
 * Strips quoted reply history from plain-text email content, including:
 * - Single-line and multi-line "On <date> ... wrote:" headers (Gmail, Apple Mail, Yahoo)
 * - Inline "On <date> ... wrote:" appended right after the reply text
 * - Outlook "-----Original Message-----", underline dividers, and "From: ... Sent/Date:" blocks
 * - Leading ">" quoted lines
 */
function stripQuotedPlainText(text) {
    const normalized = String(text || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
    if (!normalized)
        return "";
    const lines = normalized.split("\n");
    const kept = [];
    for (const line of lines) {
        const trimmed = line.trim();
        if (/^-{2,}\s*(?:original message|forwarded message)\s*-{2,}$/i.test(trimmed) ||
            /^_{6,}$/.test(trimmed) ||
            /^from:\s+.+@.+$/i.test(trimmed) ||
            /^>/.test(trimmed)) {
            break;
        }
        kept.push(line);
    }
    let result = kept.join("\n").trim();
    for (const pattern of MULTILINE_QUOTE_HEADER_PATTERNS) {
        const match = pattern.exec(result);
        if (match) {
            result = result.slice(0, match.index).trim();
        }
    }
    // Strip trailing standalone "On <date> ... <email@domain>" or truncated Gmail quote header ending in "..."
    result = result
        .replace(new RegExp(`(?:^|[\\s\\n])On\\s+${QUOTE_DATE_PREFIX}[^\\n]{0,200}$`, "i"), (frag) => /\bwrote:\s*$/i.test(frag) ||
        /<[^>\s]+@[^>\s]+>/.test(frag) ||
        (/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/i.test(frag) &&
            /\b\d{1,2}:\d{2}\s*(?:AM|PM)\b/i.test(frag) &&
            /(?:\.{3}|…)\s*$/.test(frag))
        ? ""
        : frag)
        .trim();
    return result;
}
/**
 * Converts HTML or plain text into a clean single-line notification preview
 * with quoted email history removed.
 */
function stripHtmlForPreview(input, maxLen = 140) {
    if (!input)
        return "";
    // Remove HTML quote containers before flattening tags so Gmail/Outlook history cannot leak
    const withoutHtmlQuotes = String(input)
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<div[^>]*class=["'][^"']*(?:gmail_quote|gmail_extra|gmail_attr|yahoo_quoted)[^"']*["'][\s\S]*$/i, " ")
        .replace(/<div[^>]*id=["'](?:appendonsend|divRplyFwdMsg)["'][\s\S]*$/i, " ")
        .replace(/<blockquote[^>]*>[\s\S]*?<\/blockquote>/gi, " ")
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, "\n")
        // Match real HTML tags only so email angle-brackets like <user@domain.com> remain intact for quote stripping
        .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^>]*)?\/?>/g, " ")
        .replace(/&nbsp;/gi, " ")
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'");
    const stripped = stripQuotedPlainText(withoutHtmlQuotes);
    const text = stripped.replace(/\s+/g, " ").trim();
    if (text.length <= maxLen)
        return text;
    return `${text.slice(0, maxLen).trimEnd()}...`;
}
