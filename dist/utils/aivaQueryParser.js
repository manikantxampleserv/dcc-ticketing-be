"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AIVA_STOP_WORDS = exports.ACTIVE_EXCLUDED_STATUSES = exports.SUPPORT_LEVEL_ORDER = exports.SUPPORT_LEVEL_LABELS = void 0;
exports.normalizeSupportLevelKey = normalizeSupportLevelKey;
exports.getSupportLevelLabel = getSupportLevelLabel;
exports.extractTicketNumbers = extractTicketNumbers;
exports.detectSupportLevels = detectSupportLevels;
exports.detectTimeRange = detectTimeRange;
exports.isFollowUpQuestion = isFollowUpQuestion;
exports.parseAivaQuestion = parseAivaQuestion;
exports.SUPPORT_LEVEL_LABELS = {
    L1: "L1 - Support",
    L2: "L2 - Support",
    L3: "L3 - Support",
    CR: "Change Request",
    PR: "Product Roadmap",
    OTHER: "OTHERS N/A",
};
exports.SUPPORT_LEVEL_ORDER = ["L1", "L2", "L3", "CR", "PR", "OTHER"];
exports.ACTIVE_EXCLUDED_STATUSES = ["Resolved", "Closed", "Merged"];
function normalizeSupportLevelKey(raw) {
    const cleaned = String(raw || "").trim().toUpperCase();
    if (!cleaned ||
        cleaned === "OT" ||
        cleaned === "OTHER" ||
        cleaned === "OTHERS" ||
        cleaned === "N/A" ||
        cleaned === "NA" ||
        cleaned === "NONE") {
        return "OTHER";
    }
    if (/^L[\s-]?1\b/.test(cleaned))
        return "L1";
    if (/^L[\s-]?2\b/.test(cleaned))
        return "L2";
    if (/^L[\s-]?3\b/.test(cleaned))
        return "L3";
    if (cleaned === "CR" || cleaned.includes("CHANGE REQUEST"))
        return "CR";
    if (cleaned === "PR" || cleaned.includes("PRODUCT ROADMAP"))
        return "PR";
    return cleaned;
}
function getSupportLevelLabel(key) {
    return exports.SUPPORT_LEVEL_LABELS[key] || key;
}
function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}
function endOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
}
const MONTH_INDEX = {
    jan: 0,
    january: 0,
    feb: 1,
    february: 1,
    mar: 2,
    march: 2,
    apr: 3,
    april: 3,
    may: 4,
    jun: 5,
    june: 5,
    jul: 6,
    july: 6,
    aug: 7,
    august: 7,
    sep: 8,
    sept: 8,
    september: 8,
    oct: 9,
    october: 9,
    nov: 10,
    november: 10,
    dec: 11,
    december: 11,
};
const STOP_WORDS = new Set([
    "show",
    "me",
    "the",
    "of",
    "for",
    "in",
    "on",
    "to",
    "at",
    "by",
    "as",
    "a",
    "an",
    "is",
    "are",
    "was",
    "were",
    "be",
    "been",
    "being",
    "what",
    "which",
    "who",
    "where",
    "when",
    "why",
    "how",
    "many",
    "much",
    "all",
    "any",
    "some",
    "total",
    "count",
    "number",
    "numbers",
    "about",
    "tell",
    "find",
    "get",
    "list",
    "view",
    "check",
    "with",
    "without",
    "from",
    "and",
    "or",
    "but",
    "not",
    "no",
    "have",
    "has",
    "had",
    "do",
    "does",
    "did",
    "we",
    "us",
    "our",
    "my",
    "mine",
    "their",
    "there",
    "this",
    "that",
    "these",
    "those",
    "them",
    "ticket",
    "tickets",
    "ticketing",
    "tckt",
    "user",
    "users",
    "agent",
    "agents",
    "staff",
    "customer",
    "customers",
    "client",
    "clients",
    "company",
    "companies",
    "status",
    "level",
    "levels",
    "support",
    "priority",
    "priorities",
    "category",
    "categories",
    "type",
    "types",
    "source",
    "sources",
    "details",
    "detail",
    "summary",
    "report",
    "reports",
    "overview",
    "breakdown",
    "system",
    "please",
    "can",
    "could",
    "would",
    "will",
    "give",
    "assigned",
    "unassigned",
    "assign",
    "currently",
    "current",
    "right",
    "now",
    "like",
    "only",
    "still",
    "just",
    "also",
    "more",
    "than",
    "between",
    "today",
    "yesterday",
    "week",
    "month",
    "year",
    "last",
    "past",
    "days",
    "day",
    "kitne",
    "kitna",
    "kitni",
    "hai",
    "hain",
    "ka",
    "ki",
    "ke",
    "batao",
    "btao",
    "dikhao",
    "open",
    "new",
    "progress",
    "resolved",
    "closed",
    "merged",
    "pending",
    "active",
    "unsolved",
    "waiting",
    "response",
    "technical",
    "team",
    "reopen",
    "reopened",
    "sla",
    "breach",
    "breached",
    "overdue",
    "warning",
    "paused",
    "within",
    "met",
    "email",
    "phone",
    "chat",
    "web",
    "portal",
    "vs",
    "versus",
    "each",
    "per",
    "other",
    "others",
    "hours",
    "hour",
    "used",
    "remaining",
    "left",
    "limit",
    "applicable",
]);
exports.AIVA_STOP_WORDS = STOP_WORDS;
function isLikelyStandaloneYear(token, now) {
    if (!/^(?:19|20)\d{2}$/.test(token))
        return false;
    const year = Number(token);
    return year >= 2015 && year <= now.getFullYear() + 2;
}
function extractTicketNumbers(question, now = new Date()) {
    const results = new Set();
    // Explicit prefixed ticket references: #14543, ticket #14543, ticket no. TCKT-123, ticket 14543
    const prefixed = question.matchAll(/(?:#|ticket\s*(?:no\.?|number|id|#)?\s*)([A-Za-z0-9][A-Za-z0-9_-]{1,24})/gi);
    for (const match of prefixed) {
        const token = (match[1] || "").trim();
        // Must contain at least one digit so words like "ticket have" or "ticket count" never match
        if (token && /\d/.test(token)) {
            results.add(token);
        }
    }
    // Standalone 4-7 digit numbers (excluding obvious calendar years unless prefixed above)
    const standalone = question.matchAll(/\b(\d{4,7})\b/g);
    for (const match of standalone) {
        const token = match[1];
        if (!token || isLikelyStandaloneYear(token, now))
            continue;
        results.add(token);
    }
    // Alphanumeric ticket codes like TCKT-14543, ZEN-14543, or TKT1234
    const codes = question.matchAll(/\b((?:tckt|tkt|zen|zd|inc|req)[-_]?\d{2,10})\b/gi);
    for (const match of codes) {
        if (match[1])
            results.add(match[1]);
    }
    return Array.from(results);
}
function detectSupportLevels(question) {
    const levels = new Set();
    const consumed = [];
    const rules = [
        {
            key: "L1",
            patterns: [/\bl[\s-]?1\b/gi, /\blevel[\s-]?1\b/gi, /\btier[\s-]?1\b/gi],
        },
        {
            key: "L2",
            patterns: [/\bl[\s-]?2\b/gi, /\blevel[\s-]?2\b/gi, /\btier[\s-]?2\b/gi],
        },
        {
            key: "L3",
            patterns: [/\bl[\s-]?3\b/gi, /\blevel[\s-]?3\b/gi, /\btier[\s-]?3\b/gi],
        },
        {
            key: "CR",
            patterns: [/\bcr\b/gi, /\bchange\s+requests?\b/gi],
        },
        {
            key: "PR",
            patterns: [/\bpr\b/gi, /\bproduct\s+roadmaps?\b/gi],
        },
        {
            key: "OTHER",
            patterns: [
                /\bot\b/gi,
                /\bother\s+(?:support\s+)?levels?\b/gi,
                /\bothers\s+n\/?a\b/gi,
                /\bno\s+(?:support\s+)?level\b/gi,
                /\bwithout\s+(?:support\s+)?level\b/gi,
                /\bunclassified\b/gi,
                /\blevel\s+not\s+set\b/gi,
            ],
        },
    ];
    for (const rule of rules) {
        for (const pattern of rule.patterns) {
            const matches = question.match(pattern);
            if (matches && matches.length > 0) {
                levels.add(rule.key);
                for (const m of matches) {
                    consumed.push(...m.toLowerCase().split(/\s+/));
                }
            }
        }
    }
    return { levels: Array.from(levels), consumed };
}
function detectTimeRange(question, now = new Date()) {
    const q = question.toLowerCase();
    let field = "created_at";
    if (/\bresolved\s+(?:today|yesterday|this|last|in|on)\b/.test(q)) {
        field = "resolved_at";
    }
    else if (/\bclosed\s+(?:today|yesterday|this|last|in|on)\b/.test(q)) {
        field = "closed_at";
    }
    // Explicit ISO date: YYYY-MM-DD
    const isoMatch = q.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
    if (isoMatch) {
        const dt = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
        if (!Number.isNaN(dt.getTime())) {
            return {
                label: isoMatch[0],
                start: startOfDay(dt),
                end: endOfDay(dt),
                field,
            };
        }
    }
    if (/\btoday\b/.test(q)) {
        return { label: "Today", start: startOfDay(now), end: endOfDay(now), field };
    }
    if (/\byesterday\b/.test(q)) {
        const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
        return { label: "Yesterday", start: startOfDay(y), end: endOfDay(y), field };
    }
    const lastNDays = q.match(/\b(?:last|past)\s+(\d{1,3})\s+days?\b/);
    if (lastNDays) {
        const days = Math.max(1, Math.min(365, Number(lastNDays[1])));
        const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
        return { label: `Last ${days} days`, start: startOfDay(start), end: endOfDay(now), field };
    }
    if (/\bthis\s+week\b/.test(q)) {
        const day = now.getDay();
        const diffToMonday = day === 0 ? 6 : day - 1;
        const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMonday);
        return { label: "This week", start: startOfDay(monday), end: endOfDay(now), field };
    }
    if (/\blast\s+week\b/.test(q)) {
        const day = now.getDay();
        const diffToMonday = day === 0 ? 6 : day - 1;
        const thisMonday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - diffToMonday);
        const lastMonday = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 7);
        const lastSunday = new Date(thisMonday.getFullYear(), thisMonday.getMonth(), thisMonday.getDate() - 1);
        return { label: "Last week", start: startOfDay(lastMonday), end: endOfDay(lastSunday), field };
    }
    if (/\bthis\s+month\b/.test(q)) {
        const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
        return { label: "This month", start, end: endOfDay(now), field };
    }
    if (/\blast\s+month\b/.test(q)) {
        const start = new Date(now.getFullYear(), now.getMonth() - 1, 1, 0, 0, 0, 0);
        const end = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);
        return { label: "Last month", start, end, field };
    }
    if (/\bthis\s+year\b/.test(q)) {
        const start = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);
        return { label: `This year (${now.getFullYear()})`, start, end: endOfDay(now), field };
    }
    if (/\blast\s+year\b/.test(q)) {
        const y = now.getFullYear() - 1;
        return {
            label: `Last year (${y})`,
            start: new Date(y, 0, 1, 0, 0, 0, 0),
            end: new Date(y, 11, 31, 23, 59, 59, 999),
            field,
        };
    }
    // Specific month name (+ optional year): "in December 2026", "Nov tickets", "January"
    const monthNames = Object.keys(MONTH_INDEX).join("|");
    const monthMatch = q.match(new RegExp(`\\b(${monthNames})(?:\\s+(20\\d{2}))?\\b`, "i"));
    if (monthMatch) {
        const monthWord = monthMatch[1].toLowerCase();
        // Avoid matching the verb/modal "may" unless clearly preceded by "in", "for", "of", "during" or followed by a year
        const isAmbiguousMay = monthWord === "may" &&
            !monthMatch[2] &&
            !new RegExp(`\\b(?:in|for|of|during|month)\\s+may\\b`, "i").test(q);
        if (!isAmbiguousMay) {
            const mIdx = MONTH_INDEX[monthWord];
            const explicitYear = monthMatch[2] ? Number(monthMatch[2]) : null;
            const year = explicitYear !== null && explicitYear !== void 0 ? explicitYear : (mIdx > now.getMonth() ? now.getFullYear() - 1 : now.getFullYear());
            const start = new Date(year, mIdx, 1, 0, 0, 0, 0);
            const end = new Date(year, mIdx + 1, 0, 23, 59, 59, 999);
            const label = start.toLocaleString("en-US", { month: "long", year: "numeric" });
            return { label, start, end, field };
        }
    }
    // Explicit year: "in 2025", "for 2026"
    const yearMatch = q.match(/\b(?:in|for|of|year|from)\s+(20\d{2})\b/);
    if (yearMatch) {
        const y = Number(yearMatch[1]);
        return {
            label: String(y),
            start: new Date(y, 0, 1, 0, 0, 0, 0),
            end: new Date(y, 11, 31, 23, 59, 59, 999),
            field,
        };
    }
    return null;
}
function isFollowUpQuestion(question) {
    const q = question.trim().toLowerCase();
    if (q.split(/\s+/).length > 10)
        return false;
    return (/^(?:and|what about|how about|of those|of them|among those|among them|from those|for those)\b/.test(q) || /\b(?:of those|of them|among them|those tickets|them)\b/.test(q));
}
function parseAivaQuestion(question, now = new Date(), previousUserQuestion) {
    const trimmed = question.trim();
    const qLower = trimmed.toLowerCase();
    const ticketNumbers = extractTicketNumbers(trimmed, now);
    const { levels: supportLevels, consumed } = detectSupportLevels(trimmed);
    const consumedSet = new Set(consumed);
    const followUp = isFollowUpQuestion(trimmed);
    if (followUp && supportLevels.length === 0 && previousUserQuestion) {
        const prevLevels = detectSupportLevels(previousUserQuestion);
        if (prevLevels.levels.length > 0) {
            supportLevels.push(...prevLevels.levels);
        }
    }
    // Status detection
    const statuses = new Set();
    let explicitOpenOnly = false;
    let activeOnly = false;
    let reopenedOnly = false;
    if (/\bwaiting\s+for\s+customer\b/.test(qLower)) {
        statuses.add("Waiting for Customer Response");
    }
    if (/\bwaiting\s+for\s+tech(?:nical)?\b/.test(qLower)) {
        statuses.add("Waiting for Technical Team Response");
    }
    if (/\bin[\s-]?progress\b/.test(qLower)) {
        statuses.add("In Progress");
    }
    if (/\bresolved\b/.test(qLower)) {
        statuses.add("Resolved");
    }
    if (/\bclosed\b/.test(qLower)) {
        statuses.add("Closed");
    }
    if (/\bmerged\b/.test(qLower)) {
        statuses.add("Merged");
    }
    if (/\bnew\b/.test(qLower)) {
        statuses.add("New");
    }
    if (/\bopen\b/.test(qLower) && !/\bre[\s-]?open/.test(qLower)) {
        statuses.add("Open");
        if (/\b(?:status\s*(?:is|=)?\s*open|only\s+open)\b/.test(qLower) || statuses.has("New")) {
            explicitOpenOnly = true;
        }
    }
    if (/\bre[\s-]?open(?:ed)?\b/.test(qLower)) {
        reopenedOnly = true;
    }
    if (/\b(?:active|unsolved|pending|incomplete|still\s+open|unresolved|not\s+closed|not\s+resolved)\b/.test(qLower)) {
        activeOnly = true;
    }
    // SLA status detection
    const slaStatuses = new Set();
    if (/\b(?:breach(?:ed)?|overdue|missed\s+sla|sla\s+miss(?:ed)?)\b/.test(qLower)) {
        slaStatuses.add("Breached");
    }
    if (/\b(?:sla\s+warning|warning|due\s+soon|at\s+risk)\b/.test(qLower)) {
        slaStatuses.add("Warning");
    }
    if (/\bpaused\b/.test(qLower)) {
        slaStatuses.add("Paused");
    }
    if (/\b(?:within\s+sla|on\s+track)\b/.test(qLower)) {
        slaStatuses.add("Within");
    }
    if (/\bsla\s+met\b/.test(qLower)) {
        slaStatuses.add("Met");
    }
    // Assignment detection
    let assignment = null;
    if (/\b(?:un[\s-]?assigned|not\s+assigned|no\s+agent)\b/.test(qLower)) {
        assignment = "unassigned";
    }
    else if (/\b(?:my\s+tickets?|assigned\s+to\s+me|do\s+i\s+have)\b/.test(qLower)) {
        assignment = "mine";
    }
    // Source detection
    const sources = [];
    if (/\b(?:via|from|by|source)\s+(?:e-?mail)\b/.test(qLower) || /\be-?mail\s+tickets?\b/.test(qLower)) {
        sources.push("Email");
    }
    if (/\b(?:via|from|by|source)\s+phone\b/.test(qLower) || /\bphone\s+tickets?\b/.test(qLower)) {
        sources.push("Phone");
    }
    if (/\b(?:via|from|by|source)\s+chat\b/.test(qLower) || /\bchat\s+tickets?\b/.test(qLower)) {
        sources.push("Chat");
    }
    if (/\b(?:via|from|by|source)\s+(?:web|portal)\b/.test(qLower) || /\b(?:web|portal)\s+tickets?\b/.test(qLower)) {
        sources.push("Web");
    }
    const timeRange = detectTimeRange(trimmed, now);
    const isCountQuestion = /\b(?:how\s+many|count|total|number\s+of|kitne|kitna|kitni)\b/.test(qLower);
    const isListQuestion = /\b(?:show|list|display|give\s+me|get\s+me|which|find|dikhao)\b/.test(qLower);
    const isSupportLevelBreakdownQuestion = supportLevels.length > 1 ||
        /\b(?:support\s+levels?|by\s+level|level[\s-]?wise|each\s+level|all\s+levels)\b/.test(qLower);
    const isSupportHoursQuestion = /\b(?:l[\s-]?1\s+(?:support\s+)?hours?|used\s+hours?|remaining\s+hours?|ticket\s+limit|applicable)\b/.test(qLower);
    const isSlaQuestion = /\bsla\b/.test(qLower) || slaStatuses.size > 0;
    const isCustomerQuestion = /\b(?:customer|customers|client|clients)\b/.test(qLower);
    const isAgentQuestion = /\b(?:user|users|agent|agents|staff|workload|performance|assignee)\b/.test(qLower);
    const isCompanyQuestion = /\b(?:company|companies|organization|org)\b/.test(qLower);
    // Extract meaningful remaining keywords (excluding ticket numbers, stop words, level tokens, months)
    const ticketNumSet = new Set(ticketNumbers.map((t) => t.toLowerCase()));
    const rawTokens = trimmed
        .replace(/[#?!.,;:'"()\/\\]/g, " ")
        .split(/\s+/)
        .map((w) => w.trim())
        .filter(Boolean);
    const subjectKeywords = rawTokens.filter((word) => {
        const low = word.toLowerCase();
        if (low.length < 2)
            return false;
        if (STOP_WORDS.has(low))
            return false;
        if (consumedSet.has(low))
            return false;
        if (ticketNumSet.has(low))
            return false;
        if (MONTH_INDEX[low] !== undefined)
            return false;
        if (/^\d+$/.test(low))
            return false;
        return true;
    });
    return {
        ticketNumbers,
        supportLevels,
        statuses: Array.from(statuses),
        activeOnly,
        explicitOpenOnly,
        reopenedOnly,
        slaStatuses: Array.from(slaStatuses),
        assignment,
        sources,
        timeRange,
        isCountQuestion,
        isListQuestion,
        isSupportLevelBreakdownQuestion,
        isSupportHoursQuestion,
        isSlaQuestion,
        isCustomerQuestion,
        isAgentQuestion,
        isCompanyQuestion,
        isFollowUp: followUp,
        consumedTerms: Array.from(consumedSet),
        subjectKeywords,
    };
}
