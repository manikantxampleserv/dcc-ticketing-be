import { GoogleGenAI } from "@google/genai";
import prisma from "./prisma.config";
import { isPrivilegedRoleName } from "./rolePermissions";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

let aiTablesChecked = false;

async function ensureAiChatTables(): Promise<void> {
  if (aiTablesChecked) return;
  try {
    await prisma.$executeRawUnsafe(`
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
  } catch (err) {
    console.warn("⚠️ Could not verify AI chat tables:", err);
  }
}

export interface AivaChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: number;
  reason?: string;
  links?: Array<{ label: string; path: string }>;
}

export interface AivaChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: AivaChatMessage[];
}

export interface AivaSessionSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
  preview: string;
}

function pruneLast24Hours(messages: AivaChatMessage[]): AivaChatMessage[] {
  const cutoff = Date.now() - ONE_DAY_MS;
  return messages
    .filter(
      (m) =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        typeof m.timestamp === "number" &&
        m.timestamp >= cutoff,
    )
    .slice(-60);
}

function pruneSessionsLast24Hours(
  sessions: AivaChatSession[],
): AivaChatSession[] {
  const cutoff = Date.now() - ONE_DAY_MS;
  return sessions
    .map((s) => {
      const prunedMessages = pruneLast24Hours(
        Array.isArray(s?.messages) ? s.messages : [],
      );
      const latestMsgTime =
        prunedMessages[prunedMessages.length - 1]?.timestamp || s.updatedAt || s.createdAt;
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

function toSessionSummaries(sessions: AivaChatSession[]): AivaSessionSummary[] {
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

async function pruneExpiredAiChats(userId: number): Promise<void> {
  await ensureAiChatTables();
  const cutoff = new Date(Date.now() - ONE_DAY_MS);
  await prisma.$executeRaw`
    DELETE FROM dbo.ai_chat_messages
    WHERE user_id = ${userId} AND created_at < ${cutoff}
  `;
  await prisma.$executeRaw`
    DELETE FROM dbo.ai_chat_sessions
    WHERE user_id = ${userId} AND updated_at < ${cutoff}
  `;
}

function parseLinks(raw?: string | null): Array<{ label: string; path: string }> | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : undefined;
  } catch {
    return undefined;
  }
}

async function loadSessions(userId: number): Promise<AivaChatSession[]> {
  await pruneExpiredAiChats(userId);

  const sessionRows = await prisma.$queryRaw<
    Array<{
      id: string;
      title: string;
      created_at: Date;
      updated_at: Date;
    }>
  >`
    SELECT TOP 25 id, title, created_at, updated_at
    FROM dbo.ai_chat_sessions
    WHERE user_id = ${userId}
    ORDER BY updated_at DESC
  `;

  if (sessionRows.length === 0) return [];

  const msgRows = await prisma.$queryRaw<
    Array<{
      id: string;
      session_id: string;
      role: string;
      content: string;
      reason: string | null;
      links: string | null;
      created_at: Date;
    }>
  >`
    SELECT id, session_id, role, content, reason, links, created_at
    FROM dbo.ai_chat_messages
    WHERE user_id = ${userId}
    ORDER BY created_at ASC
  `;

  const msgsBySession = new Map<string, AivaChatMessage[]>();
  for (const m of msgRows) {
    const list = msgsBySession.get(m.session_id) || [];
    const parsedLinks = parseLinks(m.links);
    list.push({
      id: m.id,
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content,
      timestamp: new Date(m.created_at).getTime(),
      ...(m.reason ? { reason: m.reason } : {}),
      ...(parsedLinks ? { links: parsedLinks } : {}),
    });
    msgsBySession.set(m.session_id, list);
  }

  return sessionRows.map((s) => ({
    id: s.id,
    title: s.title || "New Chat",
    createdAt: new Date(s.created_at).getTime(),
    updatedAt: new Date(s.updated_at).getTime(),
    messages: (msgsBySession.get(s.id) || []).slice(-60),
  }));
}

export async function getAivaHistory(
  userId: number,
  requestedSessionId?: string | null,
): Promise<{
  sessions: AivaSessionSummary[];
  activeSessionId: string | null;
  history: AivaChatMessage[];
}> {
  const sessions = await loadSessions(userId);
  if (sessions.length === 0) {
    return {
      sessions: [],
      activeSessionId: null,
      history: [],
    };
  }

  const active =
    (requestedSessionId &&
      sessions.find((s) => s.id === requestedSessionId)) ||
    sessions[0];

  return {
    sessions: toSessionSummaries(sessions),
    activeSessionId: active.id,
    history: active.messages,
  };
}

export async function createAivaSession(userId: number): Promise<{
  sessions: AivaSessionSummary[];
  activeSessionId: string;
  history: AivaChatMessage[];
}> {
  const sessions = await loadSessions(userId);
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

  await prisma.$executeRaw`
    INSERT INTO dbo.ai_chat_sessions (id, user_id, title, created_at, updated_at)
    VALUES (${sessionId}, ${userId}, ${"New Chat"}, ${now}, ${now})
  `;

  const updatedSessions = await loadSessions(userId);
  return {
    sessions: toSessionSummaries(updatedSessions),
    activeSessionId: sessionId,
    history: [],
  };
}

export async function clearAivaHistory(
  userId: number,
  sessionId?: string | null,
): Promise<{
  sessions: AivaSessionSummary[];
  activeSessionId: string | null;
  history: AivaChatMessage[];
}> {
  await ensureAiChatTables();

  if (!sessionId) {
    await prisma.$executeRaw`
      DELETE FROM dbo.ai_chat_messages WHERE user_id = ${userId}
    `;
    await prisma.$executeRaw`
      DELETE FROM dbo.ai_chat_sessions WHERE user_id = ${userId}
    `;
    return {
      sessions: [],
      activeSessionId: null,
      history: [],
    };
  }

  await prisma.$executeRaw`
    DELETE FROM dbo.ai_chat_messages
    WHERE session_id = ${sessionId} AND user_id = ${userId}
  `;
  await prisma.$executeRaw`
    DELETE FROM dbo.ai_chat_sessions
    WHERE id = ${sessionId} AND user_id = ${userId}
  `;

  const remaining = await loadSessions(userId);
  const nextActive = remaining[0] || null;
  return {
    sessions: toSessionSummaries(remaining),
    activeSessionId: nextActive?.id || null,
    history: nextActive?.messages || [],
  };
}

function extractSearchTerms(question: string): string[] {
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

async function gatherTicketingContext(question: string, userId: number) {
  const user = await prisma.users.findUnique({
    where: { id: userId },
    select: {
      id: true,
      first_name: true,
      last_name: true,
      email: true,
      user_role: { select: { name: true } },
    },
  });

  const roleName = user?.user_role?.name || "";
  const isPrivileged = isPrivilegedRoleName(roleName);
  const scopeWhere = isPrivileged ? {} : { assigned_agent_id: userId };

  const qLower = question.toLowerCase();
  const links: Array<{ label: string; path: string }> = [];

  // 1. Detect specific ticket number(s) like #13458, 13458, TCKT-13458
  const ticketNumMatches = Array.from(
    question.matchAll(/(?:#|ticket\s*(?:no\.?|number|#)?\s*)([A-Za-z0-9-]{3,20})|\b(\d{4,7})\b/gi),
  )
    .map((m) => (m[1] || m[2] || "").trim())
    .filter(Boolean);

  let matchedTickets: any[] = [];
  if (ticketNumMatches.length > 0) {
    matchedTickets = await prisma.tickets.findMany({
      where: {
        ...scopeWhere,
        OR: ticketNumMatches.map((num) => ({
          ticket_number: { contains: num },
        })),
      },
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

  const [
    totalTickets,
    openCount,
    inProgressCount,
    resolvedCount,
    closedCount,
    breachedCount,
    unassignedCount,
    todayCount,
    yearCount,
  ] = await Promise.all([
    prisma.tickets.count({ where: scopeWhere }),
    prisma.tickets.count({ where: { ...scopeWhere, status: { in: ["New", "Open"] } } }),
    prisma.tickets.count({ where: { ...scopeWhere, status: "In Progress" } }),
    prisma.tickets.count({ where: { ...scopeWhere, status: "Resolved" } }),
    prisma.tickets.count({ where: { ...scopeWhere, status: "Closed" } }),
    prisma.tickets.count({
      where: {
        ...scopeWhere,
        sla_status: "Breached",
        status: { notIn: ["Closed", "Resolved"] },
      },
    }),
    prisma.tickets.count({
      where: {
        ...scopeWhere,
        assigned_agent_id: null,
        status: { notIn: ["Closed", "Resolved"] },
      },
    }),
    prisma.tickets.count({
      where: { ...scopeWhere, created_at: { gte: startOfToday } },
    }),
    prisma.tickets.count({
      where: { ...scopeWhere, created_at: { gte: startOfYear } },
    }),
  ]);

  // 3. Recent / filtered tickets relevant to keywords
  const recentTicketWhere: any = { ...scopeWhere };
  if (qLower.includes("breach")) {
    recentTicketWhere.sla_status = "Breached";
    recentTicketWhere.status = { notIn: ["Closed", "Resolved"] };
  } else if (qLower.includes("unassigned")) {
    recentTicketWhere.assigned_agent_id = null;
    recentTicketWhere.status = { notIn: ["Closed", "Resolved"] };
  } else if (qLower.includes("new")) {
    recentTicketWhere.status = "New";
  } else if (qLower.includes("open")) {
    recentTicketWhere.status = "Open";
  } else if (qLower.includes("in progress")) {
    recentTicketWhere.status = "In Progress";
  } else if (qLower.includes("resolved")) {
    recentTicketWhere.status = "Resolved";
  } else if (qLower.includes("closed")) {
    recentTicketWhere.status = "Closed";
  }

  const terms = extractSearchTerms(question);
  if (matchedTickets.length === 0 && terms.length > 0 && qLower.includes("ticket")) {
    recentTicketWhere.OR = terms.slice(0, 3).map((term) => ({
      subject: { contains: term },
    }));
  }

  const geminiQueryLimit = Math.max(
    1,
    Math.min(Number(process.env.PRISMA_QUERY_LIMIT_FOR_GEMINI) || 8, 50),
  );

  const relevantTickets =
    matchedTickets.length > 0
      ? []
      : await prisma.tickets.findMany({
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
  let matchedCustomers: any[] = [];
  if (
    qLower.includes("customer") ||
    qLower.includes("client") ||
    qLower.includes("company") ||
    terms.length > 0
  ) {
    const custWhere: any = { is_active: true };
    if (terms.length > 0 && !qLower.includes("top customer") && !qLower.includes("most ticket")) {
      custWhere.OR = terms.slice(0, 3).flatMap((term) => [
        { first_name: { contains: term } },
        { last_name: { contains: term } },
        { email: { contains: term } },
        { companies: { company_name: { contains: term } } },
      ]);
    }
    matchedCustomers = await prisma.customers.findMany({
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
  let matchedUsers: any[] = [];
  if (
    qLower.includes("user") ||
    qLower.includes("agent") ||
    qLower.includes("workload") ||
    qLower.includes("performance") ||
    qLower.includes("staff") ||
    terms.length > 0
  ) {
    const userWhere: any = { is_active: { not: false } };
    if (terms.length > 0 && !qLower.includes("workload") && !qLower.includes("performance")) {
      userWhere.OR = terms.slice(0, 3).flatMap((term) => [
        { first_name: { contains: term } },
        { last_name: { contains: term } },
        { email: { contains: term } },
      ]);
    }
    matchedUsers = await prisma.users.findMany({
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
    ? await prisma.sla_configurations.findMany({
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
      name: `${user?.first_name || ""} ${user?.last_name || ""}`.trim() || "User",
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
}

function buildFallbackAnswer(question: string, ctx: Awaited<ReturnType<typeof gatherTicketingContext>>): string {
  const q = question.toLowerCase();
  const lines: string[] = [];

  if (ctx.matchedTickets.length > 0) {
    lines.push(`Here ${ctx.matchedTickets.length === 1 ? "is the ticket" : "are the matching tickets"} from the system:`);
    for (const t of ctx.matchedTickets) {
      const assignee = t.agents_user
        ? `${t.agents_user.first_name} ${t.agents_user.last_name}`.trim()
        : "Unassigned";
      const customer = t.customers
        ? `${t.customers.first_name || ""} ${t.customers.last_name || ""}`.trim() || t.customers.email
        : t.customer_name || t.customer_email || "—";
      lines.push(
        `\n• **#${t.ticket_number}** — ${t.subject}\n  Status: **${t.status}** | Priority: **${t.sla_priority?.priority || "—"}** | SLA: **${t.sla_status || "Within"}**\n  Customer: ${customer} | Assigned Agent: ${assignee}`,
      );
      if (t.ticket_comments?.length > 0) {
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
    lines.push(
      `Currently there are **${ctx.metrics.activeBreachedCount} active SLA-breached tickets** out of **${ctx.metrics.openCount + ctx.metrics.inProgressCount}** open/in-progress tickets.`,
    );
    lines.push("\n**Active SLA Policies:**");
    for (const rule of ctx.slaRules) {
      lines.push(
        `• **${rule.priority}**: First Response **${rule.response_time_hours}h**, Resolution **${rule.resolution_time_hours}h** (${rule.business_hours_only ? "Business Hours" : "24/7"})`,
      );
    }
    return lines.join("\n");
  }

  if (
    (q.includes("customer") || q.includes("client")) &&
    ctx.matchedCustomers.length > 0
  ) {
    lines.push("Here are the matching customers and their ticket counts:");
    for (const c of ctx.matchedCustomers) {
      const name = `${c.first_name || ""} ${c.last_name || ""}`.trim() || c.email;
      const companyName = c.companies?.company_name;
      lines.push(
        `• **${name}** (${c.email}${companyName ? ` · ${companyName}` : ""}) — **${c._count?.tickets || 0}** tickets`,
      );
    }
    return lines.join("\n");
  }

  if (
    (q.includes("user") || q.includes("agent") || q.includes("workload") || q.includes("performance")) &&
    ctx.matchedUsers.length > 0
  ) {
    lines.push("Here are the matching users/agents and their assigned ticket counts:");
    for (const u of ctx.matchedUsers) {
      const name = `${u.first_name} ${u.last_name}`.trim();
      lines.push(
        `• **${name}** (${u.user_role?.name || "Agent"}${u.user_department?.department_name ? ` · ${u.user_department.department_name}` : ""}) — **${u._count?.agents_user || 0}** assigned tickets`,
      );
    }
    return lines.join("\n");
  }

  // General ticket overview
  lines.push(
    `Here is the live ticketing overview (${ctx.currentUser.scope}):`,
    `• **Total Tickets:** ${ctx.metrics.totalTickets} (**${ctx.metrics.createdThisYear}** this year, **${ctx.metrics.createdToday}** today)`,
    `• **Open:** ${ctx.metrics.openCount} | **In Progress:** ${ctx.metrics.inProgressCount} | **Resolved:** ${ctx.metrics.resolvedCount} | **Closed:** ${ctx.metrics.closedCount}`,
    `• **Active SLA Breached:** ${ctx.metrics.activeBreachedCount} | **Active Unassigned:** ${ctx.metrics.activeUnassignedCount}`,
  );

  if (ctx.relevantTickets.length > 0) {
    lines.push("\n**Matching / Recent Tickets:**");
    for (const t of ctx.relevantTickets) {
      const assignee = t.agents_user
        ? `${t.agents_user.first_name} ${t.agents_user.last_name}`.trim()
        : "Unassigned";
      lines.push(
        `• **#${t.ticket_number}** (${t.status}, SLA: ${t.sla_status || "Within"}) — ${t.subject} [Agent: ${assignee}]`,
      );
    }
  }

  return lines.join("\n");
}

export async function askAiva(
  userId: number,
  rawQuestion: string,
  requestedSessionId?: string | null,
): Promise<{
  reply: AivaChatMessage;
  activeSessionId: string;
  history: AivaChatMessage[];
  sessions: AivaSessionSummary[];
}> {
  const question = rawQuestion.trim();
  const sessions = await loadSessions(userId);
  const targetSession =
    (requestedSessionId &&
      sessions.find((s) => s.id === requestedSessionId)) ||
    null;

  const existingHistory = targetSession?.messages || [];
  const ctx = await gatherTicketingContext(question, userId);

  let answerText = "";
  let aiFallbackReason: string | undefined;
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;

  if (!apiKey) {
    aiFallbackReason =
      "GEMINI_API_KEY is not configured on the server; answered using live database lookup.";
  } else {
    try {
      const ai = new GoogleGenAI({ apiKey });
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

      const geminiModel =
        (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim() ||
        "gemini-2.5-flash";

      const response = await ai.models.generateContent({
        model: geminiModel,
        contents: prompt,
      });

      const generated = response.text?.trim();
      if (generated) {
        answerText = generated;
      } else {
        aiFallbackReason =
          "AI model returned an empty response; answered using live database lookup.";
      }
    } catch (err: any) {
      const errMsg = err?.message || "Unknown AI service error";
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
  const userMessage: AivaChatMessage = {
    id: `u-${now}`,
    role: "user",
    content: question,
    timestamp: now,
  };
  const assistantMessage: AivaChatMessage = {
    id: `a-${now + 1}`,
    role: "assistant",
    content: answerText,
    timestamp: now + 1,
    ...(aiFallbackReason ? { reason: aiFallbackReason } : {}),
    ...(ctx.links.length > 0 ? { links: ctx.links } : {}),
  };

  const sessionId = targetSession?.id || `chat-${now}`;
  const title =
    targetSession && targetSession.title && targetSession.title !== "New Chat"
      ? targetSession.title
      : question.length > 48
        ? `${question.slice(0, 48)}...`
        : question;

  if (!targetSession) {
    await prisma.$executeRaw`
      INSERT INTO dbo.ai_chat_sessions (id, user_id, title, created_at, updated_at)
      VALUES (${sessionId}, ${userId}, ${title}, ${userDate}, ${assistantDate})
    `;
  } else {
    await prisma.$executeRaw`
      UPDATE dbo.ai_chat_sessions
      SET title = ${title}, updated_at = ${assistantDate}
      WHERE id = ${sessionId} AND user_id = ${userId}
    `;
  }

  const linksJson = ctx.links.length > 0 ? JSON.stringify(ctx.links) : null;

  await prisma.$executeRaw`
    INSERT INTO dbo.ai_chat_messages (id, session_id, user_id, role, content, reason, links, created_at)
    VALUES (${userMessage.id}, ${sessionId}, ${userId}, ${"user"}, ${question}, ${null}, ${null}, ${userDate})
  `;

  await prisma.$executeRaw`
    INSERT INTO dbo.ai_chat_messages (id, session_id, user_id, role, content, reason, links, created_at)
    VALUES (${assistantMessage.id}, ${sessionId}, ${userId}, ${"assistant"}, ${answerText}, ${aiFallbackReason || null}, ${linksJson}, ${assistantDate})
  `;

  const updatedSessions = await loadSessions(userId);
  const activeSession = updatedSessions.find((s) => s.id === sessionId);

  return {
    reply: assistantMessage,
    activeSessionId: sessionId,
    history: activeSession?.messages || [userMessage, assistantMessage],
    sessions: toSessionSummaries(updatedSessions),
  };
}
