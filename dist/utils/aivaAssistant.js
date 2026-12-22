"use strict";
var __awaiter = (this && this.__awaiter) || function (thisArg, _arguments, P, generator) {
    function adopt(value) { return value instanceof P ? value : new P(function (resolve) { resolve(value); }); }
    return new (P || (P = Promise))(function (resolve, reject) {
        function fulfilled(value) { try { step(generator.next(value)); } catch (e) { reject(e); } }
        function rejected(value) { try { step(generator["throw"](value)); } catch (e) { reject(e); } }
        function step(result) { result.done ? resolve(result.value) : adopt(result.value).then(fulfilled, rejected); }
        step((generator = generator.apply(thisArg, _arguments || [])).next());
    });
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.getAivaHistory = getAivaHistory;
exports.createAivaSession = createAivaSession;
exports.clearAivaHistory = clearAivaHistory;
exports.askAiva = askAiva;
const genai_1 = require("@google/genai");
const prisma_config_1 = __importDefault(require("./prisma.config"));
const rolePermissions_1 = require("./rolePermissions");
const ONE_DAY_MS = 24 * 60 * 60 * 1000;
let aiTablesChecked = false;
function ensureAiChatTables() {
    return __awaiter(this, void 0, void 0, function* () {
        if (aiTablesChecked)
            return;
        try {
            yield prisma_config_1.default.$executeRawUnsafe(`
      IF OBJECT_ID(N'dbo.ai_chat_sessions', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.ai_chat_sessions (
          id NVARCHAR(100) NOT NULL PRIMARY KEY,
          user_id INT NOT NULL,
          title NVARCHAR(255) NOT NULL CONSTRAINT DF_ai_chat_sessions_title DEFAULT N'New Chat',
          created_at DATETIME2 NOT NULL CONSTRAINT DF_ai_chat_sessions_created DEFAULT SYSUTCDATETIME(),
          updated_at DATETIME2 NOT NULL CONSTRAINT DF_ai_chat_sessions_updated DEFAULT SYSUTCDATETIME()
        );
        CREATE INDEX IX_ai_chat_sessions_user_updated ON dbo.ai_chat_sessions (user_id, updated_at DESC);
      END;

      IF OBJECT_ID(N'dbo.ai_chat_messages', N'U') IS NULL
      BEGIN
        CREATE TABLE dbo.ai_chat_messages (
          id NVARCHAR(100) NOT NULL PRIMARY KEY,
          session_id NVARCHAR(100) NOT NULL,
          user_id INT NOT NULL,
          role NVARCHAR(20) NOT NULL,
          content NVARCHAR(MAX) NOT NULL,
          reason NVARCHAR(MAX) NULL,
          links NVARCHAR(MAX) NULL,
          created_at DATETIME2 NOT NULL CONSTRAINT DF_ai_chat_messages_created DEFAULT SYSUTCDATETIME(),
          CONSTRAINT FK_ai_chat_messages_session FOREIGN KEY (session_id)
            REFERENCES dbo.ai_chat_sessions(id) ON DELETE CASCADE
        );
        CREATE INDEX IX_ai_chat_messages_session_created ON dbo.ai_chat_messages (session_id, created_at ASC);
        CREATE INDEX IX_ai_chat_messages_user_created ON dbo.ai_chat_messages (user_id, created_at ASC);
      END;
    `);
            aiTablesChecked = true;
        }
        catch (err) {
            console.warn("⚠️ Could not verify AI chat tables:", err);
        }
    });
}
function pruneLast24Hours(messages) {
    const cutoff = Date.now() - ONE_DAY_MS;
    return messages
        .filter((m) => m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        typeof m.timestamp === "number" &&
        m.timestamp >= cutoff)
        .slice(-60);
}
function pruneSessionsLast24Hours(sessions) {
    const cutoff = Date.now() - ONE_DAY_MS;
    return sessions
        .map((s) => {
        var _a;
        const prunedMessages = pruneLast24Hours(Array.isArray(s === null || s === void 0 ? void 0 : s.messages) ? s.messages : []);
        const latestMsgTime = ((_a = prunedMessages[prunedMessages.length - 1]) === null || _a === void 0 ? void 0 : _a.timestamp) || s.updatedAt || s.createdAt;
        return {
            id: String(s.id || `chat-${Date.now()}`),
            title: String(s.title || "New Chat"),
            createdAt: Number(s.createdAt || latestMsgTime || Date.now()),
            updatedAt: Number(latestMsgTime || Date.now()),
            messages: prunedMessages,
        };
    })
        .filter((s) => s.updatedAt >= cutoff && (s.messages.length > 0 || Date.now() - s.createdAt < ONE_DAY_MS))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 25);
}
function toSessionSummaries(sessions) {
    return sessions.map((s) => {
        const last = s.messages[s.messages.length - 1];
        return {
            id: s.id,
            title: s.title,
            createdAt: s.createdAt,
            updatedAt: s.updatedAt,
            messageCount: s.messages.length,
            preview: last
                ? String(last.content).replace(/\*\*/g, "").slice(0, 70)
                : "No messages yet",
        };
    });
}
function pruneExpiredAiChats(userId) {
    return __awaiter(this, void 0, void 0, function* () {
        yield ensureAiChatTables();
        const cutoff = new Date(Date.now() - ONE_DAY_MS);
        yield prisma_config_1.default.$executeRaw `
    DELETE FROM dbo.ai_chat_messages
    WHERE user_id = ${userId} AND created_at < ${cutoff}
  `;
        yield prisma_config_1.default.$executeRaw `
    DELETE FROM dbo.ai_chat_sessions
    WHERE user_id = ${userId} AND updated_at < ${cutoff}
  `;
    });
}
function parseLinks(raw) {
    if (!raw)
        return undefined;
    try {
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) && parsed.length > 0 ? parsed : undefined;
    }
    catch (_a) {
        return undefined;
    }
}
function loadSessions(userId) {
    return __awaiter(this, void 0, void 0, function* () {
        yield pruneExpiredAiChats(userId);
        const sessionRows = yield prisma_config_1.default.$queryRaw `
    SELECT TOP 25 id, title, created_at, updated_at
    FROM dbo.ai_chat_sessions
    WHERE user_id = ${userId}
    ORDER BY updated_at DESC
  `;
        if (sessionRows.length === 0)
            return [];
        const msgRows = yield prisma_config_1.default.$queryRaw `
    SELECT id, session_id, role, content, reason, links, created_at
    FROM dbo.ai_chat_messages
    WHERE user_id = ${userId}
    ORDER BY created_at ASC
  `;
        const msgsBySession = new Map();
        for (const m of msgRows) {
            const list = msgsBySession.get(m.session_id) || [];
            const parsedLinks = parseLinks(m.links);
            list.push(Object.assign(Object.assign({ id: m.id, role: m.role === "assistant" ? "assistant" : "user", content: m.content, timestamp: new Date(m.created_at).getTime() }, (m.reason ? { reason: m.reason } : {})), (parsedLinks ? { links: parsedLinks } : {})));
            msgsBySession.set(m.session_id, list);
        }
        return sessionRows.map((s) => ({
            id: s.id,
            title: s.title || "New Chat",
            createdAt: new Date(s.created_at).getTime(),
            updatedAt: new Date(s.updated_at).getTime(),
            messages: (msgsBySession.get(s.id) || []).slice(-60),
        }));
    });
}
function getAivaHistory(userId, requestedSessionId) {
    return __awaiter(this, void 0, void 0, function* () {
        const sessions = yield loadSessions(userId);
        if (sessions.length === 0) {
            return {
                sessions: [],
                activeSessionId: null,
                history: [],
            };
        }
        const active = (requestedSessionId &&
            sessions.find((s) => s.id === requestedSessionId)) ||
            sessions[0];
        return {
            sessions: toSessionSummaries(sessions),
            activeSessionId: active.id,
            history: active.messages,
        };
    });
}
function createAivaSession(userId) {
    return __awaiter(this, void 0, void 0, function* () {
        const sessions = yield loadSessions(userId);
        const existingEmpty = sessions.find((s) => s.messages.length === 0);
        if (existingEmpty) {
            return {
                sessions: toSessionSummaries(sessions),
                activeSessionId: existingEmpty.id,
                history: [],
            };
        }
        const now = new Date();
        const sessionId = `chat-${now.getTime()}`;
        yield prisma_config_1.default.$executeRaw `
    INSERT INTO dbo.ai_chat_sessions (id, user_id, title, created_at, updated_at)
    VALUES (${sessionId}, ${userId}, ${"New Chat"}, ${now}, ${now})
  `;
        const updatedSessions = yield loadSessions(userId);
        return {
            sessions: toSessionSummaries(updatedSessions),
            activeSessionId: sessionId,
            history: [],
        };
    });
}
function clearAivaHistory(userId, sessionId) {
    return __awaiter(this, void 0, void 0, function* () {
        yield ensureAiChatTables();
        if (!sessionId) {
            yield prisma_config_1.default.$executeRaw `
      DELETE FROM dbo.ai_chat_messages WHERE user_id = ${userId}
    `;
            yield prisma_config_1.default.$executeRaw `
      DELETE FROM dbo.ai_chat_sessions WHERE user_id = ${userId}
    `;
            return {
                sessions: [],
                activeSessionId: null,
                history: [],
            };
        }
        yield prisma_config_1.default.$executeRaw `
    DELETE FROM dbo.ai_chat_messages
    WHERE session_id = ${sessionId} AND user_id = ${userId}
  `;
        yield prisma_config_1.default.$executeRaw `
    DELETE FROM dbo.ai_chat_sessions
    WHERE id = ${sessionId} AND user_id = ${userId}
  `;
        const remaining = yield loadSessions(userId);
        const nextActive = remaining[0] || null;
        return {
            sessions: toSessionSummaries(remaining),
            activeSessionId: (nextActive === null || nextActive === void 0 ? void 0 : nextActive.id) || null,
            history: (nextActive === null || nextActive === void 0 ? void 0 : nextActive.messages) || [],
        };
    });
}
function extractSearchTerms(question) {
    const stopWords = new Set([
        "show",
        "me",
        "the",
        "of",
        "for",
        "in",
        "on",
        "to",
        "a",
        "an",
        "is",
        "are",
        "was",
        "were",
        "what",
        "which",
        "who",
        "how",
        "many",
        "all",
        "about",
        "tell",
        "find",
        "get",
        "list",
        "with",
        "from",
        "and",
        "or",
        "ticket",
        "tickets",
        "user",
        "users",
        "agent",
        "agents",
        "customer",
        "customers",
        "status",
        "details",
        "detail",
        "summary",
        "report",
        "system",
        "please",
        "can",
        "you",
        "give",
        "my",
        "our",
    ]);
    return question
        .replace(/[#?!.,;:'"()]/g, " ")
        .split(/\s+/)
        .map((w) => w.trim())
        .filter((w) => w.length >= 2 && !stopWords.has(w.toLowerCase()));
}
function gatherTicketingContext(question, userId) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a;
        const user = yield prisma_config_1.default.users.findUnique({
            where: { id: userId },
            select: {
                id: true,
                first_name: true,
                last_name: true,
                email: true,
                user_role: { select: { name: true } },
            },
        });
        const roleName = ((_a = user === null || user === void 0 ? void 0 : user.user_role) === null || _a === void 0 ? void 0 : _a.name) || "";
        const isPrivileged = (0, rolePermissions_1.isPrivilegedRoleName)(roleName);
        const scopeWhere = isPrivileged ? {} : { assigned_agent_id: userId };
        const qLower = question.toLowerCase();
        const links = [];
        // 1. Detect specific ticket number(s) like #13458, 13458, TCKT-13458
        const ticketNumMatches = Array.from(question.matchAll(/(?:#|ticket\s*(?:no\.?|number|#)?\s*)([A-Za-z0-9-]{3,20})|\b(\d{4,7})\b/gi))
            .map((m) => (m[1] || m[2] || "").trim())
            .filter(Boolean);
        let matchedTickets = [];
        if (ticketNumMatches.length > 0) {
            matchedTickets = yield prisma_config_1.default.tickets.findMany({
                where: Object.assign(Object.assign({}, scopeWhere), { OR: ticketNumMatches.map((num) => ({
                        ticket_number: { contains: num },
                    })) }),
                include: {
                    sla_priority: { select: { priority: true, response_time_hours: true, resolution_time_hours: true } },
                    agents_user: { select: { id: true, first_name: true, last_name: true, email: true } },
                    customers: { select: { id: true, first_name: true, last_name: true, email: true, companies: { select: { company_name: true } } } },
                    categories: { select: { category_name: true } },
                    ticket_comments: {
                        orderBy: { created_at: "desc" },
                        take: 3,
                        select: {
                            comment_text: true,
                            is_internal: true,
                            created_at: true,
                            ticket_comment_users: { select: { first_name: true, last_name: true } },
                            ticket_comment_customers: { select: { first_name: true, last_name: true } },
                        },
                    },
                },
                take: 5,
            });
            matchedTickets.forEach((t) => {
                links.push({
                    label: `Open Ticket #${t.ticket_number}`,
                    path: `/tickets/${t.id}`,
                });
            });
        }
        // 2. Overall ticket metrics
        const now = new Date();
        const startOfYear = new Date(now.getFullYear(), 0, 1);
        const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        const [totalTickets, openCount, inProgressCount, resolvedCount, closedCount, breachedCount, unassignedCount, todayCount, yearCount,] = yield Promise.all([
            prisma_config_1.default.tickets.count({ where: scopeWhere }),
            prisma_config_1.default.tickets.count({ where: Object.assign(Object.assign({}, scopeWhere), { status: { in: ["New", "Open"] } }) }),
            prisma_config_1.default.tickets.count({ where: Object.assign(Object.assign({}, scopeWhere), { status: "In Progress" }) }),
            prisma_config_1.default.tickets.count({ where: Object.assign(Object.assign({}, scopeWhere), { status: "Resolved" }) }),
            prisma_config_1.default.tickets.count({ where: Object.assign(Object.assign({}, scopeWhere), { status: "Closed" }) }),
            prisma_config_1.default.tickets.count({
                where: Object.assign(Object.assign({}, scopeWhere), { sla_status: "Breached", status: { notIn: ["Closed", "Resolved"] } }),
            }),
            prisma_config_1.default.tickets.count({
                where: Object.assign(Object.assign({}, scopeWhere), { assigned_agent_id: null, status: { notIn: ["Closed", "Resolved"] } }),
            }),
            prisma_config_1.default.tickets.count({
                where: Object.assign(Object.assign({}, scopeWhere), { created_at: { gte: startOfToday } }),
            }),
            prisma_config_1.default.tickets.count({
                where: Object.assign(Object.assign({}, scopeWhere), { created_at: { gte: startOfYear } }),
            }),
        ]);
        // 3. Recent / filtered tickets relevant to keywords
        const recentTicketWhere = Object.assign({}, scopeWhere);
        if (qLower.includes("breach")) {
            recentTicketWhere.sla_status = "Breached";
            recentTicketWhere.status = { notIn: ["Closed", "Resolved"] };
        }
        else if (qLower.includes("unassigned")) {
            recentTicketWhere.assigned_agent_id = null;
            recentTicketWhere.status = { notIn: ["Closed", "Resolved"] };
        }
        else if (qLower.includes("new")) {
            recentTicketWhere.status = "New";
        }
        else if (qLower.includes("open")) {
            recentTicketWhere.status = "Open";
        }
        else if (qLower.includes("in progress")) {
            recentTicketWhere.status = "In Progress";
        }
        else if (qLower.includes("resolved")) {
            recentTicketWhere.status = "Resolved";
        }
        else if (qLower.includes("closed")) {
            recentTicketWhere.status = "Closed";
        }
        const terms = extractSearchTerms(question);
        if (matchedTickets.length === 0 && terms.length > 0 && qLower.includes("ticket")) {
            recentTicketWhere.OR = terms.slice(0, 3).map((term) => ({
                subject: { contains: term },
            }));
        }
        const geminiQueryLimit = Math.max(1, Math.min(Number(process.env.PRISMA_QUERY_LIMIT_FOR_GEMINI) || 8, 50));
        const relevantTickets = matchedTickets.length > 0
            ? []
            : yield prisma_config_1.default.tickets.findMany({
                where: recentTicketWhere,
                orderBy: { created_at: "desc" },
                take: geminiQueryLimit,
                select: {
                    id: true,
                    ticket_number: true,
                    subject: true,
                    status: true,
                    sla_status: true,
                    created_at: true,
                    customer_name: true,
                    customer_email: true,
                    agents_user: { select: { first_name: true, last_name: true } },
                    sla_priority: { select: { priority: true } },
                },
            });
        // 4. Customer search / top customers
        let matchedCustomers = [];
        if (qLower.includes("customer") ||
            qLower.includes("client") ||
            qLower.includes("company") ||
            terms.length > 0) {
            const custWhere = { is_active: true };
            if (terms.length > 0 && !qLower.includes("top customer") && !qLower.includes("most ticket")) {
                custWhere.OR = terms.slice(0, 3).flatMap((term) => [
                    { first_name: { contains: term } },
                    { last_name: { contains: term } },
                    { email: { contains: term } },
                    { companies: { company_name: { contains: term } } },
                ]);
            }
            matchedCustomers = yield prisma_config_1.default.customers.findMany({
                where: custWhere,
                take: geminiQueryLimit,
                select: {
                    id: true,
                    first_name: true,
                    last_name: true,
                    email: true,
                    companies: { select: { company_name: true } },
                    _count: { select: { tickets: true } },
                },
                orderBy: { tickets: { _count: "desc" } },
            });
            if (qLower.includes("customer")) {
                matchedCustomers.slice(0, 3).forEach((c) => {
                    links.push({
                        label: `Customer: ${`${c.first_name || ""} ${c.last_name || ""}`.trim() || c.email}`,
                        path: `/customers/${c.id}`,
                    });
                });
            }
        }
        // 5. User / Agent workload
        let matchedUsers = [];
        if (qLower.includes("user") ||
            qLower.includes("agent") ||
            qLower.includes("workload") ||
            qLower.includes("performance") ||
            qLower.includes("staff") ||
            terms.length > 0) {
            const userWhere = { is_active: { not: false } };
            if (terms.length > 0 && !qLower.includes("workload") && !qLower.includes("performance")) {
                userWhere.OR = terms.slice(0, 3).flatMap((term) => [
                    { first_name: { contains: term } },
                    { last_name: { contains: term } },
                    { email: { contains: term } },
                ]);
            }
            matchedUsers = yield prisma_config_1.default.users.findMany({
                where: userWhere,
                take: geminiQueryLimit,
                select: {
                    id: true,
                    first_name: true,
                    last_name: true,
                    email: true,
                    user_role: { select: { name: true } },
                    user_department: { select: { department_name: true } },
                    _count: { select: { agents_user: true } },
                },
                orderBy: { agents_user: { _count: "desc" } },
            });
            if (qLower.includes("user") || qLower.includes("agent")) {
                matchedUsers.slice(0, 3).forEach((u) => {
                    links.push({
                        label: `Agent: ${`${u.first_name} ${u.last_name}`.trim()}`,
                        path: `/users/${u.id}`,
                    });
                });
            }
        }
        // 6. SLA Rules (if asked about SLA)
        const slaRules = qLower.includes("sla")
            ? yield prisma_config_1.default.sla_configurations.findMany({
                where: { is_active: true },
                select: {
                    priority: true,
                    response_time_hours: true,
                    resolution_time_hours: true,
                    business_hours_only: true,
                },
            })
            : [];
        return {
            currentUser: {
                name: `${(user === null || user === void 0 ? void 0 : user.first_name) || ""} ${(user === null || user === void 0 ? void 0 : user.last_name) || ""}`.trim() || "User",
                role: roleName || "Agent",
                scope: isPrivileged ? "Full Organization" : "Assigned Tickets",
            },
            metrics: {
                totalTickets,
                openCount,
                inProgressCount,
                resolvedCount,
                closedCount,
                activeBreachedCount: breachedCount,
                activeUnassignedCount: unassignedCount,
                createdToday: todayCount,
                createdThisYear: yearCount,
            },
            matchedTickets,
            relevantTickets,
            matchedCustomers,
            matchedUsers,
            slaRules,
            links: links.slice(0, 5),
        };
    });
}
function buildFallbackAnswer(question, ctx) {
    var _a, _b, _c, _d, _e, _f, _g;
    const q = question.toLowerCase();
    const lines = [];
    if (ctx.matchedTickets.length > 0) {
        lines.push(`Here ${ctx.matchedTickets.length === 1 ? "is the ticket" : "are the matching tickets"} from the system:`);
        for (const t of ctx.matchedTickets) {
            const assignee = t.agents_user
                ? `${t.agents_user.first_name} ${t.agents_user.last_name}`.trim()
                : "Unassigned";
            const customer = t.customers
                ? `${t.customers.first_name || ""} ${t.customers.last_name || ""}`.trim() || t.customers.email
                : t.customer_name || t.customer_email || "—";
            lines.push(`\n• **#${t.ticket_number}** — ${t.subject}\n  Status: **${t.status}** | Priority: **${((_a = t.sla_priority) === null || _a === void 0 ? void 0 : _a.priority) || "—"}** | SLA: **${t.sla_status || "Within"}**\n  Customer: ${customer} | Assigned Agent: ${assignee}`);
            if (((_b = t.ticket_comments) === null || _b === void 0 ? void 0 : _b.length) > 0) {
                const latest = t.ticket_comments[0];
                const snippet = String(latest.comment_text || "")
                    .replace(/<[^>]+>/g, " ")
                    .replace(/\s+/g, " ")
                    .trim()
                    .slice(0, 140);
                if (snippet) {
                    lines.push(`  Latest update: "${snippet}${snippet.length >= 140 ? "..." : ""}"`);
                }
            }
        }
        return lines.join("\n");
    }
    if (q.includes("sla") && ctx.slaRules.length > 0) {
        lines.push(`Currently there are **${ctx.metrics.activeBreachedCount} active SLA-breached tickets** out of **${ctx.metrics.openCount + ctx.metrics.inProgressCount}** open/in-progress tickets.`);
        lines.push("\n**Active SLA Policies:**");
        for (const rule of ctx.slaRules) {
            lines.push(`• **${rule.priority}**: First Response **${rule.response_time_hours}h**, Resolution **${rule.resolution_time_hours}h** (${rule.business_hours_only ? "Business Hours" : "24/7"})`);
        }
        return lines.join("\n");
    }
    if ((q.includes("customer") || q.includes("client")) &&
        ctx.matchedCustomers.length > 0) {
        lines.push("Here are the matching customers and their ticket counts:");
        for (const c of ctx.matchedCustomers) {
            const name = `${c.first_name || ""} ${c.last_name || ""}`.trim() || c.email;
            const companyName = (_c = c.companies) === null || _c === void 0 ? void 0 : _c.company_name;
            lines.push(`• **${name}** (${c.email}${companyName ? ` · ${companyName}` : ""}) — **${((_d = c._count) === null || _d === void 0 ? void 0 : _d.tickets) || 0}** tickets`);
        }
        return lines.join("\n");
    }
    if ((q.includes("user") || q.includes("agent") || q.includes("workload") || q.includes("performance")) &&
        ctx.matchedUsers.length > 0) {
        lines.push("Here are the matching users/agents and their assigned ticket counts:");
        for (const u of ctx.matchedUsers) {
            const name = `${u.first_name} ${u.last_name}`.trim();
            lines.push(`• **${name}** (${((_e = u.user_role) === null || _e === void 0 ? void 0 : _e.name) || "Agent"}${((_f = u.user_department) === null || _f === void 0 ? void 0 : _f.department_name) ? ` · ${u.user_department.department_name}` : ""}) — **${((_g = u._count) === null || _g === void 0 ? void 0 : _g.agents_user) || 0}** assigned tickets`);
        }
        return lines.join("\n");
    }
    // General ticket overview
    lines.push(`Here is the live ticketing overview (${ctx.currentUser.scope}):`, `• **Total Tickets:** ${ctx.metrics.totalTickets} (**${ctx.metrics.createdThisYear}** this year, **${ctx.metrics.createdToday}** today)`, `• **Open:** ${ctx.metrics.openCount} | **In Progress:** ${ctx.metrics.inProgressCount} | **Resolved:** ${ctx.metrics.resolvedCount} | **Closed:** ${ctx.metrics.closedCount}`, `• **Active SLA Breached:** ${ctx.metrics.activeBreachedCount} | **Active Unassigned:** ${ctx.metrics.activeUnassignedCount}`);
    if (ctx.relevantTickets.length > 0) {
        lines.push("\n**Matching / Recent Tickets:**");
        for (const t of ctx.relevantTickets) {
            const assignee = t.agents_user
                ? `${t.agents_user.first_name} ${t.agents_user.last_name}`.trim()
                : "Unassigned";
            lines.push(`• **#${t.ticket_number}** (${t.status}, SLA: ${t.sla_status || "Within"}) — ${t.subject} [Agent: ${assignee}]`);
        }
    }
    return lines.join("\n");
}
function askAiva(userId, rawQuestion, requestedSessionId) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a;
        const question = rawQuestion.trim();
        const sessions = yield loadSessions(userId);
        const targetSession = (requestedSessionId &&
            sessions.find((s) => s.id === requestedSessionId)) ||
            null;
        const existingHistory = (targetSession === null || targetSession === void 0 ? void 0 : targetSession.messages) || [];
        const ctx = yield gatherTicketingContext(question, userId);
        let answerText = "";
        let aiFallbackReason;
        const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
        if (!apiKey) {
            aiFallbackReason =
                "GEMINI_API_KEY is not configured on the server; answered using live database lookup.";
        }
        else {
            try {
                const ai = new genai_1.GoogleGenAI({ apiKey });
                const recentTurns = existingHistory
                    .slice(-10)
                    .map((m) => `${m.role === "user" ? "User" : "Aiva"}: ${m.content}`)
                    .join("\n");
                const prompt = `You are Aiva, the friendly, concise AI assistant built into the DoubleClick IT Support Ticketing System.
Answer the user's question ONLY about the ticketing system (tickets, SLAs, users/agents, customers, reports, workflows) using the live database snapshot below.
If the user asks something completely unrelated to ticketing or support operations, politely guide them back to ticketing topics.
Keep answers clear, structured with bullet points when listing items, and cite exact ticket numbers, counts, and names from the snapshot.

Current User: ${ctx.currentUser.name} (${ctx.currentUser.role}, Scope: ${ctx.currentUser.scope})

Recent 24h Conversation:
${recentTurns || "(New conversation)"}

Live Ticketing Data Snapshot:
${JSON.stringify({
                    metrics: ctx.metrics,
                    matchedTickets: ctx.matchedTickets,
                    relevantTickets: ctx.relevantTickets,
                    matchedCustomers: ctx.matchedCustomers,
                    matchedUsers: ctx.matchedUsers,
                    slaRules: ctx.slaRules,
                })}

User Question: ${question}`;
                const geminiModel = (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim() ||
                    "gemini-2.5-flash";
                const response = yield ai.models.generateContent({
                    model: geminiModel,
                    contents: prompt,
                });
                const generated = (_a = response.text) === null || _a === void 0 ? void 0 : _a.trim();
                if (generated) {
                    answerText = generated;
                }
                else {
                    aiFallbackReason =
                        "AI model returned an empty response; answered using live database lookup.";
                }
            }
            catch (err) {
                const errMsg = (err === null || err === void 0 ? void 0 : err.message) || "Unknown AI service error";
                aiFallbackReason = `AI model could not proceed (${errMsg}); answered using live database lookup.`;
                console.warn("⚠️ Aiva Gemini fallback triggered:", errMsg);
            }
        }
        if (!answerText) {
            answerText = buildFallbackAnswer(question, ctx);
        }
        const now = Date.now();
        const userDate = new Date(now);
        const assistantDate = new Date(now + 1);
        const userMessage = {
            id: `u-${now}`,
            role: "user",
            content: question,
            timestamp: now,
        };
        const assistantMessage = Object.assign(Object.assign({ id: `a-${now + 1}`, role: "assistant", content: answerText, timestamp: now + 1 }, (aiFallbackReason ? { reason: aiFallbackReason } : {})), (ctx.links.length > 0 ? { links: ctx.links } : {}));
        const sessionId = (targetSession === null || targetSession === void 0 ? void 0 : targetSession.id) || `chat-${now}`;
        const title = targetSession && targetSession.title && targetSession.title !== "New Chat"
            ? targetSession.title
            : question.length > 48
                ? `${question.slice(0, 48)}...`
                : question;
        if (!targetSession) {
            yield prisma_config_1.default.$executeRaw `
      INSERT INTO dbo.ai_chat_sessions (id, user_id, title, created_at, updated_at)
      VALUES (${sessionId}, ${userId}, ${title}, ${userDate}, ${assistantDate})
    `;
        }
        else {
            yield prisma_config_1.default.$executeRaw `
      UPDATE dbo.ai_chat_sessions
      SET title = ${title}, updated_at = ${assistantDate}
      WHERE id = ${sessionId} AND user_id = ${userId}
    `;
        }
        const linksJson = ctx.links.length > 0 ? JSON.stringify(ctx.links) : null;
        yield prisma_config_1.default.$executeRaw `
    INSERT INTO dbo.ai_chat_messages (id, session_id, user_id, role, content, reason, links, created_at)
    VALUES (${userMessage.id}, ${sessionId}, ${userId}, ${"user"}, ${question}, ${null}, ${null}, ${userDate})
  `;
        yield prisma_config_1.default.$executeRaw `
    INSERT INTO dbo.ai_chat_messages (id, session_id, user_id, role, content, reason, links, created_at)
    VALUES (${assistantMessage.id}, ${sessionId}, ${userId}, ${"assistant"}, ${answerText}, ${aiFallbackReason || null}, ${linksJson}, ${assistantDate})
  `;
        const updatedSessions = yield loadSessions(userId);
        const activeSession = updatedSessions.find((s) => s.id === sessionId);
        return {
            reply: assistantMessage,
            activeSessionId: sessionId,
            history: (activeSession === null || activeSession === void 0 ? void 0 : activeSession.messages) || [userMessage, assistantMessage],
            sessions: toSessionSummaries(updatedSessions),
        };
    });
}
