"use strict";
/**
 * Shared email UI primitives, HTML fragment normalization, and responsive card shell
 * for all ticketing system emails (replies, auto-replies, satisfaction, notifications).
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.escapeEmailHtml = escapeEmailHtml;
exports.formatAttachmentName = formatAttachmentName;
exports.parseAttachmentUrlList = parseAttachmentUrlList;
exports.getInitials = getInitials;
exports.formatEmailDate = formatEmailDate;
exports.getStatusBadgeStyle = getStatusBadgeStyle;
exports.formatEmailFragmentHtml = formatEmailFragmentHtml;
exports.renderAvatarCircle = renderAvatarCircle;
exports.renderPillBadge = renderPillBadge;
exports.renderAttachmentsBlock = renderAttachmentsBlock;
exports.renderThreadAttachmentLinks = renderThreadAttachmentLinks;
exports.renderEmailDocument = renderEmailDocument;
/**
 * Escapes HTML special characters for safe interpolation of plain strings.
 */
function escapeEmailHtml(value) {
    return String(value !== null && value !== void 0 ? value : "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}
/**
 * Extracts and HTML-escapes a readable filename from an attachment URL.
 */
function formatAttachmentName(url) {
    const withoutQuery = (url || "").split("?")[0];
    const rawName = withoutQuery.split("/").pop() || "Attachment";
    try {
        return escapeEmailHtml(decodeURIComponent(rawName));
    }
    catch (_a) {
        return escapeEmailHtml(rawName);
    }
}
/**
 * Safely parses `attachment_urls` from array, JSON array string, single URL, or CSV.
 */
function parseAttachmentUrlList(raw) {
    if (!raw)
        return [];
    if (Array.isArray(raw)) {
        return raw.map((u) => String(u || "").trim()).filter(Boolean);
    }
    if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (!trimmed)
            return [];
        if (trimmed.startsWith("[")) {
            try {
                const parsed = JSON.parse(trimmed);
                if (Array.isArray(parsed)) {
                    return parsed.map((u) => String(u || "").trim()).filter(Boolean);
                }
            }
            catch (_a) {
                // Fallback below
            }
        }
        return trimmed
            .split(",")
            .map((u) => u.trim())
            .filter(Boolean);
    }
    return [];
}
/**
 * Computes 1-2 character uppercase initials for avatar circles.
 */
function getInitials(name) {
    const parts = (name || "S").trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0)
        return "S";
    if (parts.length === 1)
        return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
/**
 * Formats a date value into a concise readable timestamp, or empty string if invalid.
 */
function formatEmailDate(dateInput) {
    if (!dateInput)
        return "";
    const date = new Date(dateInput);
    if (Number.isNaN(date.getTime()))
        return "";
    return date.toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: true,
    });
}
/**
 * Returns status badge colors consistent across all ticketing emails.
 */
function getStatusBadgeStyle(status) {
    const normalized = (status || "Open").trim();
    switch (normalized.toLowerCase()) {
        case "open":
            return {
                label: normalized.toUpperCase(),
                bg: "#dcfce7",
                color: "#15803d",
                border: "#bbf7d0",
            };
        case "in progress":
            return {
                label: normalized.toUpperCase(),
                bg: "#dbeafe",
                color: "#1d4ed8",
                border: "#bfdbfe",
            };
        case "waiting for customer response":
        case "pending":
            return {
                label: normalized.toUpperCase(),
                bg: "#fef3c7",
                color: "#b45309",
                border: "#fde68a",
            };
        case "resolved":
            return {
                label: normalized.toUpperCase(),
                bg: "#ccfbf1",
                color: "#0f766e",
                border: "#99f6e4",
            };
        case "closed":
            return {
                label: normalized.toUpperCase(),
                bg: "#f1f5f9",
                color: "#475569",
                border: "#cbd5e1",
            };
        case "merged":
            return {
                label: normalized.toUpperCase(),
                bg: "#ede9fe",
                color: "#6d28d9",
                border: "#ddd6fe",
            };
        default:
            return {
                label: normalized.toUpperCase(),
                bg: "#fef3c7",
                color: "#b45309",
                border: "#fde68a",
            };
    }
}
const HTML_TAG_REGEX = /<(?:br|p|div|span|strong|b|em|i|u|s|strike|a|table|thead|tbody|tfoot|tr|td|th|img|ul|ol|li|h[1-6]|blockquote|pre|hr|code)\b/i;
const EMPTY_BLOCK_START_REGEX = /^(?:\s|&nbsp;|&#160;|<br\s*\/?>|<(?:p|div)(?:\s[^>]*)?>(?:\s|&nbsp;|&#160;|<br\s*\/?>)*<\/(?:p|div)>)+/i;
const EMPTY_BLOCK_END_REGEX = /(?:\s|&nbsp;|&#160;|<br\s*\/?>|<(?:p|div)(?:\s[^>]*)?>(?:\s|&nbsp;|&#160;|<br\s*\/?>)*<\/(?:p|div)>)+$/i;
function injectOrPrependInlineStyle(attrs, requiredProps, onlyIfMissingRegex) {
    const selfClosing = /\/\s*$/.test(attrs);
    const cleanAttrs = selfClosing ? attrs.replace(/\s*\/\s*$/, "") : attrs;
    const suffix = selfClosing ? " /" : "";
    const styleMatch = cleanAttrs.match(/\bstyle\s*=\s*(["'])([\s\S]*?)\1/i);
    if (styleMatch) {
        const quote = styleMatch[1];
        const existingStyle = styleMatch[2].trim();
        if (onlyIfMissingRegex && onlyIfMissingRegex.test(existingStyle)) {
            return attrs;
        }
        const separator = existingStyle && !existingStyle.endsWith(";") ? "; " : " ";
        const merged = existingStyle
            ? `${requiredProps}${separator}${existingStyle}`
            : requiredProps;
        return `${cleanAttrs.replace(styleMatch[0], `style=${quote}${merged}${quote}`)}${suffix}`;
    }
    return `${cleanAttrs} style="${requiredProps}"${suffix}`;
}
function mapQuillAndMentionStyles(html) {
    let out = html;
    const classStyleMap = [
        [/\bql-size-small\b/i, "font-size: 11px;"],
        [/\bql-size-large\b/i, "font-size: 16px;"],
        [/\bql-size-huge\b/i, "font-size: 19px;"],
        [/\bql-align-center\b/i, "text-align: center;"],
        [/\bql-align-right\b/i, "text-align: right;"],
        [/\bql-align-justify\b/i, "text-align: justify;"],
    ];
    out = out.replace(/<([a-z0-9]+)(\s[^>]*?(?:\bclass\s*=|\bdata-type\s*=)[^>]*)>/gi, (full, tag, attrs) => {
        let nextAttrs = attrs;
        const additions = [];
        for (const [pattern, css] of classStyleMap) {
            if (pattern.test(nextAttrs)) {
                additions.push(css);
            }
        }
        if (/\bdata-type\s*=\s*["']mention["']/i.test(nextAttrs)) {
            additions.push("font-weight: 600; color: #1d4ed8; background-color: #eff6ff; padding: 1px 5px; border-radius: 4px;");
        }
        if (additions.length === 0)
            return full;
        nextAttrs = injectOrPrependInlineStyle(nextAttrs, additions.join(" "));
        return `<${tag}${nextAttrs}>`;
    });
    return out;
}
/**
 * Normalizes rich HTML or plain text (from TipTap, Quill, incoming email HTML,
 * `<pre>` wrappers, signatures, or footers) so email clients never render
 * bloated default `<p>` margins, double `<br>` linebreaks, or leaked `<style>` tags.
 */
function formatEmailFragmentHtml(raw, options = {}) {
    const input = (raw || "").replace(/\r\n?/g, "\n").trim();
    if (!input)
        return "";
    if (!HTML_TAG_REGEX.test(input)) {
        const collapsed = input.replace(/\n{3,}/g, "\n\n");
        return escapeEmailHtml(collapsed).replace(/\n/g, "<br />");
    }
    let html = input;
    // Strip document wrappers, active content, inline event handlers, and dangerous URL schemes
    html = html
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/<style[\s\S]*?<\/style>/gi, "")
        .replace(/<head[\s\S]*?<\/head>/gi, "")
        .replace(/<(iframe|object|embed|svg|form|textarea|button|input|select|noscript)\b[\s\S]*?<\/\1>/gi, "")
        .replace(/<(iframe|object|embed|svg|form|input|meta|link)\b[^>]*\/?>/gi, "")
        .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/\b(href|src)\s*=\s*(["'])\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"']*\2/gi, '$1=$2#$2')
        .replace(/<!DOCTYPE[^>]*>/gi, "")
        .replace(/<\/?(?:html|body)[^>]*>/gi, "")
        .replace(/<(?:meta|link)[^>]*>/gi, "")
        .replace(/<title[\s\S]*?<\/title>/gi, "");
    // Normalize <pre> blocks (e.g. plain-text incoming emails wrapped in <pre>)
    html = html.replace(/<pre([^>]*)>([\s\S]*?)<\/pre>/gi, (_m, attrs, inner) => {
        const cleanedInner = String(inner || "")
            .replace(/^\n+|\n+$/g, "")
            .replace(/\n{3,}/g, "\n\n");
        if (!cleanedInner.trim())
            return "";
        const styledAttrs = injectOrPrependInlineStyle(attrs || "", "white-space: pre-wrap; word-break: break-word; font-family: inherit; font-size: inherit; line-height: inherit; margin: 0 0 8px 0;", /\bwhite-space\s*:/i);
        return `<pre${styledAttrs}>${cleanedInner}</pre>`;
    });
    // Strip leading and trailing empty blocks/breaks so editors don't leave blank bands
    html = html
        .replace(EMPTY_BLOCK_START_REGEX, "")
        .replace(EMPTY_BLOCK_END_REGEX, "")
        .trim();
    if (!html)
        return "";
    // Collapse 2+ consecutive empty <p><br></p> / <div><br></div> spacers to a single break
    html = html.replace(/(?:<(?:p|div)(?:\s[^>]*)?>(?:\s|&nbsp;|&#160;|<br\s*\/?>)*<\/(?:p|div)>\s*){2,}/gi, "<br />");
    html = html.replace(/(?:<br\s*\/?>\s*){3,}/gi, "<br /><br />");
    html = mapQuillAndMentionStyles(html);
    const pGap = options.compact ? 4 : 8;
    const hGap = options.compact ? 4 : 6;
    // Give <p> tags compact inline margins so Gmail/Outlook don't apply 1em (~16px) gaps
    html = html.replace(/<p(\b[^>]*)>/gi, (_m, attrs) => {
        const nextAttrs = injectOrPrependInlineStyle(attrs || "", `margin: 0 0 ${pGap}px 0;`, /\bmargin(?:-top|-bottom)?\s*:/i);
        return `<p${nextAttrs}>`;
    });
    // Give headings compact inline margins
    html = html.replace(/<(h[1-6])(\b[^>]*)>/gi, (_m, tag, attrs) => {
        const nextAttrs = injectOrPrependInlineStyle(attrs || "", `margin: 0 0 ${hGap}px 0; line-height: 1.3;`, /\bmargin(?:-top|-bottom)?\s*:/i);
        return `<${tag}${nextAttrs}>`;
    });
    // Strip auto-centering margins on pasted signature tables & cap unresized images
    if (options.compact) {
        html = html.replace(/<table(\b[^>]*)>/gi, (_full, attrs) => {
            let nextAttrs = attrs
                .replace(/\balign\s*=\s*["']center["']/gi, 'align="left"')
                .replace(/margin\s*:\s*[^;"']*auto[^;"']*;?/gi, "margin: 0;");
            nextAttrs = injectOrPrependInlineStyle(nextAttrs, "border-collapse: collapse; margin: 0;", /\bmargin\s*:/i);
            return `<table${nextAttrs}>`;
        });
        html = html.replace(/<img(\b[^>]*)>/gi, (full, attrs) => {
            const hasWidth = /\bwidth\s*=/i.test(attrs) || /\b(?:width|max-width)\s*:/i.test(attrs);
            const hasHeight = /\bheight\s*=/i.test(attrs) || /\b(?:height|max-height)\s*:/i.test(attrs);
            if (hasWidth || hasHeight)
                return full;
            const nextAttrs = injectOrPrependInlineStyle(attrs || "", "max-width: 100%; max-height: 120px; width: auto; height: auto;");
            return `<img${nextAttrs}>`;
        });
    }
    // Zero out bottom margin on trailing paragraphs (at fragment end or before </td>/</div>)
    const pBottomRegex = new RegExp(`margin:\\s*0\\s+0\\s+${pGap}px\\s+0;`, "i");
    html = html.replace(new RegExp(`(<p\\b[^>]*?)${pBottomRegex.source}([^>]*>(?:(?!<\\/p>)[\\s\\S])*<\\/p>)(?=\\s*(?:$|<\\/(?:td|th|div)>))`, "gi"), "$1margin: 0;$2");
    return html.trim();
}
/**
 * Renders an email-client-safe circular initials badge using a table cell.
 */
function renderAvatarCircle(initials, bgColor, size = 36) {
    const fontSize = size <= 30 ? 11 : 13;
    const radius = Math.ceil(size / 2);
    return `
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
      <tr>
        <td width="${size}" height="${size}" align="center" valign="middle" style="width:${size}px; height:${size}px; border-radius:${radius}px; background-color:${bgColor}; color:#ffffff; font-size:${fontSize}px; font-weight:700; line-height:${size}px; text-align:center; mso-line-height-rule:exactly;">
          ${escapeEmailHtml(initials)}
        </td>
      </tr>
    </table>`;
}
/**
 * Renders a small inline pill badge (role, status, ticket key).
 */
function renderPillBadge(options, marginLeft = 6) {
    const borderRule = options.border ? `border:1px solid ${options.border};` : "";
    return `<span style="display:inline-block; background-color:${options.bg}; color:${options.color}; ${borderRule} padding:2px 8px; border-radius:999px; font-size:10px; font-weight:700; letter-spacing:0.3px; line-height:1.4; white-space:nowrap; vertical-align:middle;${marginLeft > 0 ? ` margin-left:${marginLeft}px;` : ""}">${escapeEmailHtml(options.label)}</span>`;
}
/**
 * Renders email-safe attachment cards (table layout; works in Outlook, Gmail, Apple Mail).
 */
function renderAttachmentsBlock(urls) {
    if (!urls || urls.length === 0)
        return "";
    const rows = urls
        .map((url) => {
        const safeUrl = escapeEmailHtml(url);
        const fileName = formatAttachmentName(url);
        return `
        <tr>
          <td style="padding:3px 0;">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:separate; border-spacing:0; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:6px;">
              <tr>
                <td style="padding:8px 12px; font-size:13px; line-height:1.4; vertical-align:middle;">
                  <span style="color:#64748b; margin-right:6px;">&#128206;</span>
                  <a href="${safeUrl}" target="_blank" style="color:#1d4ed8; font-weight:500; text-decoration:none; word-break:break-all;">${fileName}</a>
                </td>
                <td align="right" valign="middle" style="padding:8px 12px; white-space:nowrap;">
                  <a href="${safeUrl}" target="_blank" style="font-size:12px; font-weight:600; color:#2563eb; text-decoration:none;">Open</a>
                </td>
              </tr>
            </table>
          </td>
        </tr>`;
    })
        .join("");
    return `
    <div style="margin-top:14px; padding-top:12px; border-top:1px solid #f1f5f9;">
      <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.5px; color:#64748b; margin-bottom:6px;">
        Attachments (${urls.length})
      </div>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="border-collapse:collapse;">
        ${rows}
      </table>
    </div>`;
}
/**
 * Renders compact inline attachment pills for thread history cards.
 */
function renderThreadAttachmentLinks(urls) {
    if (!urls || urls.length === 0)
        return "";
    const items = urls
        .map((url) => {
        const safeUrl = escapeEmailHtml(url);
        const fileName = formatAttachmentName(url);
        return `<a href="${safeUrl}" target="_blank" style="display:inline-block; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:4px 9px; font-size:12px; color:#2563eb; text-decoration:none; margin:6px 6px 0 0; word-break:break-all;">&#128206; ${fileName}</a>`;
    })
        .join("");
    return `<div style="margin-top:4px;">${items}</div>`;
}
/**
 * Wraps ticketing email content in a consistent, responsive, full-width card shell.
 */
function renderEmailDocument(options) {
    const { title, emailType, accentColor = "#2563eb", ticketNumber, subject, headerBadge, headerTitle, headerSubtitle, bodySectionsHtml, cardFooterHtml, belowCardHtml, } = options;
    const hasTicketBar = Boolean(ticketNumber || subject || headerTitle);
    const badgeHtml = headerBadge ? renderPillBadge(headerBadge, 0) : "";
    const leftHeaderHtml = ticketNumber
        ? `
      <span style="display:inline-block; background-color:#eff6ff; color:#1d4ed8; border:1px solid #dbeafe; padding:2px 8px; border-radius:5px; font-size:12px; font-weight:700; letter-spacing:0.2px; vertical-align:middle;">#${escapeEmailHtml(ticketNumber)}</span>${subject
            ? `<span style="font-size:14px; font-weight:600; color:#0f172a; margin-left:8px; vertical-align:middle; word-break:break-word;">${escapeEmailHtml(subject)}</span>`
            : ""}`
        : `
      <div style="font-size:15px; font-weight:700; color:#0f172a; line-height:1.3;">${escapeEmailHtml(headerTitle || title)}</div>${headerSubtitle
            ? `<div style="font-size:12px; color:#64748b; margin-top:2px; line-height:1.4;">${escapeEmailHtml(headerSubtitle)}</div>`
            : ""}`;
    const headerRowHtml = hasTicketBar
        ? `
      <tr>
        <td class="dcc-card-header" style="background-color:#f8fafc; border-bottom:1px solid #e2e8f0; padding:14px 24px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
            <tr>
              <td valign="middle" style="vertical-align:middle; line-height:1.45;">
                ${leftHeaderHtml}
              </td>
              ${badgeHtml
            ? `<td class="dcc-stack-right" align="right" valign="middle" style="text-align:right; vertical-align:middle; padding-left:12px; white-space:nowrap;">${badgeHtml}</td>`
            : ""}
            </tr>
          </table>
        </td>
      </tr>`
        : "";
    const footerRowHtml = cardFooterHtml
        ? `
      <tr>
        <td class="dcc-card-footer" style="background-color:#f8fafc; border-top:1px solid #e2e8f0; padding:14px 24px; font-size:12px; color:#64748b; line-height:1.5;">
          ${cardFooterHtml}
        </td>
      </tr>`
        : "";
    return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <meta http-equiv="X-UA-Compatible" content="IE=edge" />
  <meta name="x-apple-disable-message-reformatting" />
  <title>${escapeEmailHtml(title)}</title>
  <!--[if mso]>
  <noscript>
    <xml>
      <o:OfficeDocumentSettings>
        <o:PixelsPerInch>96</o:PixelsPerInch>
      </o:OfficeDocumentSettings>
    </xml>
  </noscript>
  <![endif]-->
  <style>
    body { margin:0; padding:0; background-color:#f4f6f9; width:100% !important; -webkit-text-size-adjust:100%; -ms-text-size-adjust:100%; }
    table { border-collapse:collapse; mso-table-lspace:0pt; mso-table-rspace:0pt; }
    img { border:0; outline:none; text-decoration:none; max-width:100%; -ms-interpolation-mode:bicubic; }
    a { color:#2563eb; }
    .dcc-prose p { margin:0 0 8px 0; }
    .dcc-prose p:last-child { margin-bottom:0; }
    .dcc-prose ul, .dcc-prose ol { margin:4px 0 8px 0; padding-left:20px; }
    .dcc-prose li { margin:0 0 3px 0; }
    .dcc-prose blockquote { margin:6px 0; padding-left:12px; border-left:3px solid #cbd5e1; color:#475569; }
    .dcc-prose pre { white-space:pre-wrap; word-break:break-word; font-family:inherit; margin:0 0 8px 0; }
    .dcc-signature p { margin:0 0 3px 0 !important; line-height:1.45 !important; }
    .dcc-signature p:last-child { margin-bottom:0 !important; }
    .dcc-signature h1, .dcc-signature h2, .dcc-signature h3, .dcc-signature h4 { margin:0 0 4px 0 !important; line-height:1.3 !important; }
    .dcc-signature table { border-collapse:collapse !important; margin:0 !important; }
    .dcc-footer p { margin:0 0 3px 0 !important; line-height:1.45 !important; }
    .dcc-footer p:last-child { margin-bottom:0 !important; }
    @media only screen and (max-width: 600px) {
      .dcc-outer-pad { padding:10px 8px !important; }
      .dcc-card-header, .dcc-card-body, .dcc-card-footer { padding-left:15px !important; padding-right:15px !important; }
      .dcc-thread-card { padding:12px 14px !important; }
      .dcc-stack-right { display:block !important; width:100% !important; text-align:left !important; padding-left:0 !important; padding-top:8px !important; }
      .dcc-btn { display:block !important; width:100% !important; box-sizing:border-box !important; text-align:center !important; }
      .dcc-btn-spacer { display:block !important; width:100% !important; height:8px !important; }
    }
  </style>
</head>
<body style="margin:0; padding:0; background-color:#f4f6f9; font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif; color:#1e293b;">
  <table role="presentation" data-dcc-email="${escapeEmailHtml(emailType)}" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; background-color:#f4f6f9;">
    <tr>
      <td class="dcc-outer-pad" style="padding:16px 20px;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; margin:0;">
          <tr>
            <td>
              <div style="background-color:#ffffff; border:1px solid #e2e8f0; border-top:3px solid ${accentColor}; border-radius:10px; overflow:hidden;">
                <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%; border-collapse:collapse; background-color:#ffffff;">
                  ${headerRowHtml}
                  ${bodySectionsHtml}
                  ${footerRowHtml}
                </table>
              </div>
            </td>
          </tr>
          ${belowCardHtml
        ? `<tr><td style="padding-top:14px;">${belowCardHtml}</td></tr>`
        : ""}
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
