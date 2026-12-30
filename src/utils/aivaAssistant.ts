import { GoogleGenAI } from "@google/genai";
import prisma from "./prisma.config";
import { isPrivilegedRoleName } from "./rolePermissions";
import {
  ACTIVE_EXCLUDED_STATUSES,
  AIVA_STOP_WORDS,
  getSupportLevelLabel,
  normalizeSupportLevelKey,
  parseAivaQuestion,
  SUPPORT_LEVEL_ORDER,
} from "./aivaQueryParser";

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

interface SupportLevelBreakdownEntry {
  key: string;
  label: string;
  total: number;
  activeCount: number;
  activeUnassigned: number;
  activeBreached: number;
  statuses: Record<string, number>;
}

interface FilteredQueryResult {
  summary: string;
  appliedFilters: string[];
  exactCount: number;
  dashboardNewPlusOpenCount?: number;
  openOnlyCount?: number;
  newOnlyCount?: number;
  activeUnassignedCount: number;
  activeBreachedCount: number;
  statusBreakdown: Record<string, number>;
  supportLevelBreakdown: Record<string, number>;
  priorityBreakdown: Record<string, number>;
  slaBreakdown: Record<string, number>;
  sampleTickets: Array<{
    id: number;
    ticket_number: string;
    subject: string;
    status: string;
    support_level: string;
    priority: string;
    sla_status: string;
    source: string;
    customer: string;
    assigned_agent: string;
    category: string;
    created_at: Date | null;
  }>;
  truncated: boolean;
}

function buildLevelWhereCondition(
  requestedLevels: string[],
  rawValuesByLevel: Map<string, Array<string | null>>,
): any | null {
  if (requestedLevels.length === 0) return null;
  const rawValues: string[] = [];
  let includeNull = false;

  for (const levelKey of requestedLevels) {
    const matchedRaws = rawValuesByLevel.get(levelKey) || [];
    for (const raw of matchedRaws) {
      if (raw === null) {
        includeNull = true;
      } else {
        rawValues.push(raw);
      }
    }
    // Always include canonical DB codes so 0-row queries remain semantically exact
    if (levelKey === "OTHER") {
      includeNull = true;
      rawValues.push("", "OT");
    } else {
      rawValues.push(levelKey);
    }
  }

  const uniqueRaws = Array.from(new Set(rawValues));
  const orConditions: any[] = [];
  if (uniqueRaws.length > 0) {
    orConditions.push({ support_level_id: { in: uniqueRaws } });
  }
  if (includeNull) {
    orConditions.push({ support_level_id: null });
  }

  if (orConditions.length === 0) return null;
  if (orConditions.length === 1) return orConditions[0];
  return { OR: orConditions };
}

function formatCompactTicket(t: any) {
  const assignee = t.agents_user
    ? `${t.agents_user.first_name || ""} ${t.agents_user.last_name || ""}`.trim() ||
      t.agents_user.email ||
      "Assigned"
    : "Unassigned";
  const customer = t.customers
    ? `${t.customers.first_name || ""} ${t.customers.last_name || ""}`.trim() ||
      t.customers.email ||
      "—"
    : t.customer_name || t.customer_email || "—";
  const levelKey = normalizeSupportLevelKey(t.support_level_id);
  return {
    id: t.id,
    ticket_number: t.ticket_number,
    subject: t.subject,
    status: t.status,
    support_level: levelKey,
    priority: t.sla_priority?.priority || "—",
    sla_status: t.sla_status || "Within",
    source: t.source || "—",
    customer,
    assigned_agent: assignee,
    category: t.categories?.category_name || "—",
    created_at: t.created_at || null,
  };
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function hasWholePhrase(textLower: string, phrase: string): boolean {
  const p = phrase.trim().toLowerCase();
  if (!p) return false;
  return new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(p)}(?:$|[^a-z0-9])`, "i").test(
    textLower,
  );
}

function containsExactCount(text: string, count: number): boolean {
  const raw = String(count);
  const formatted = count.toLocaleString("en-US");
  const pattern = new RegExp(
    `(?:^|[^\\d])${escapeRegExp(raw)}(?:$|[^\\d])|(?:^|[^\\d])${escapeRegExp(formatted)}(?:$|[^\\d])`,
  );
  return pattern.test(text);
}

async function gatherTicketingContext(
  question: string,
  userId: number,
  previousUserQuestion?: string | null,
) {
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
  const scopeWhere: any = isPrivileged
    ? { is_deleted: false }
    : { assigned_agent_id: userId, is_deleted: false };

  const now = new Date();
  const parsed = parseAivaQuestion(question, now, previousUserQuestion);
  const qLower = question.toLowerCase();
  const links: Array<{ label: string; path: string }> = [];

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const startOfYesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 0, 0, 0, 0);
  const endOfYesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 59, 59, 999);
  const dayOfWeek = now.getDay();
  const startOfWeek = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - (dayOfWeek === 0 ? 6 : dayOfWeek - 1),
    0,
    0,
    0,
    0,
  );
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
  const startOfYear = new Date(now.getFullYear(), 0, 1, 0, 0, 0, 0);

  // 1. Fetch exact live database aggregates + reference tables in parallel
  const [
    totalTickets,
    openStatusCount,
    newStatusCount,
    inProgressCount,
    resolvedCount,
    closedCount,
    activeBreachedCount,
    totalBreachedCount,
    activeUnassignedCount,
    totalUnassignedCount,
    reopenedCount,
    todayCount,
    yesterdayCount,
    thisWeekCount,
    thisMonthCount,
    yearCount,
    resolvedTodayCount,
    bySupportLevelRaw,
    bySupportLevelStatusRaw,
    activeUnassignedByLevelRaw,
    activeBreachedByLevelRaw,
    byStatusRaw,
    byPriorityRaw,
    byCategoryRaw,
    bySourceRaw,
    bySlaStatusRaw,
    slaConfigs,
    categories,
    allUsers,
  ] = await Promise.all([
    prisma.tickets.count({ where: scopeWhere }),
    prisma.tickets.count({ where: { ...scopeWhere, status: "Open" } }),
    prisma.tickets.count({ where: { ...scopeWhere, status: "New" } }),
    prisma.tickets.count({ where: { ...scopeWhere, status: "In Progress" } }),
    prisma.tickets.count({ where: { ...scopeWhere, status: "Resolved" } }),
    prisma.tickets.count({ where: { ...scopeWhere, status: "Closed" } }),
    prisma.tickets.count({
      where: {
        ...scopeWhere,
        sla_status: "Breached",
        status: { notIn: ACTIVE_EXCLUDED_STATUSES },
      },
    }),
    prisma.tickets.count({
      where: { ...scopeWhere, sla_status: "Breached" },
    }),
    prisma.tickets.count({
      where: {
        ...scopeWhere,
        assigned_agent_id: null,
        status: { notIn: ACTIVE_EXCLUDED_STATUSES },
      },
    }),
    prisma.tickets.count({
      where: { ...scopeWhere, assigned_agent_id: null },
    }),
    prisma.tickets.count({
      where: { ...scopeWhere, reopen_count: { not: null, gt: 0 } },
    }),
    prisma.tickets.count({
      where: { ...scopeWhere, created_at: { gte: startOfToday, lte: endOfToday } },
    }),
    prisma.tickets.count({
      where: { ...scopeWhere, created_at: { gte: startOfYesterday, lte: endOfYesterday } },
    }),
    prisma.tickets.count({
      where: { ...scopeWhere, created_at: { gte: startOfWeek } },
    }),
    prisma.tickets.count({
      where: { ...scopeWhere, created_at: { gte: startOfMonth } },
    }),
    prisma.tickets.count({
      where: { ...scopeWhere, created_at: { gte: startOfYear } },
    }),
    prisma.tickets.count({
      where: {
        ...scopeWhere,
        status: "Resolved",
        resolved_at: { gte: startOfToday, lte: endOfToday },
      },
    }),
    prisma.tickets.groupBy({
      by: ["support_level_id"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.tickets.groupBy({
      by: ["support_level_id", "status"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.tickets.groupBy({
      by: ["support_level_id"],
      where: {
        ...scopeWhere,
        assigned_agent_id: null,
        status: { notIn: ACTIVE_EXCLUDED_STATUSES },
      },
      _count: { _all: true },
    }),
    prisma.tickets.groupBy({
      by: ["support_level_id"],
      where: {
        ...scopeWhere,
        sla_status: "Breached",
        status: { notIn: ACTIVE_EXCLUDED_STATUSES },
      },
      _count: { _all: true },
    }),
    prisma.tickets.groupBy({
      by: ["status"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.tickets.groupBy({
      by: ["priority"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.tickets.groupBy({
      by: ["category_id"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.tickets.groupBy({
      by: ["source"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.tickets.groupBy({
      by: ["sla_status"],
      where: scopeWhere,
      _count: { _all: true },
    }),
    prisma.sla_configurations.findMany({
      select: {
        id: true,
        priority: true,
        response_time_hours: true,
        resolution_time_hours: true,
        business_hours_only: true,
        is_active: true,
      },
    }),
    prisma.categories.findMany({
      select: { id: true, category_name: true, is_active: true },
    }),
    prisma.users.findMany({
      where: { is_active: { not: false } },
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
    }),
  ]);

  // 2. Build normalized lookup maps
  const priorityNameById = new Map<number, string>();
  for (const cfg of slaConfigs) {
    priorityNameById.set(cfg.id, cfg.priority);
  }
  const categoryNameById = new Map<number, string>();
  for (const cat of categories) {
    categoryNameById.set(cat.id, cat.category_name);
  }

  const rawValuesByLevel = new Map<string, Array<string | null>>();
  const bySupportLevelMap = new Map<string, SupportLevelBreakdownEntry>();

  const ensureLevelEntry = (key: string): SupportLevelBreakdownEntry => {
    let entry = bySupportLevelMap.get(key);
    if (!entry) {
      entry = {
        key,
        label: getSupportLevelLabel(key),
        total: 0,
        activeCount: 0,
        activeUnassigned: 0,
        activeBreached: 0,
        statuses: {},
      };
      bySupportLevelMap.set(key, entry);
    }
    return entry;
  };

  for (const code of SUPPORT_LEVEL_ORDER) {
    ensureLevelEntry(code);
  }

  for (const row of bySupportLevelRaw) {
    const key = normalizeSupportLevelKey(row.support_level_id);
    const entry = ensureLevelEntry(key);
    entry.total += row._count._all;
    const rawList = rawValuesByLevel.get(key) || [];
    rawList.push(row.support_level_id);
    rawValuesByLevel.set(key, rawList);
  }

  for (const row of bySupportLevelStatusRaw) {
    const key = normalizeSupportLevelKey(row.support_level_id);
    const entry = ensureLevelEntry(key);
    const statusLabel = row.status || "Unknown";
    entry.statuses[statusLabel] = (entry.statuses[statusLabel] || 0) + row._count._all;
    if (!ACTIVE_EXCLUDED_STATUSES.includes(statusLabel)) {
      entry.activeCount += row._count._all;
    }
  }

  for (const row of activeUnassignedByLevelRaw) {
    const key = normalizeSupportLevelKey(row.support_level_id);
    ensureLevelEntry(key).activeUnassigned += row._count._all;
  }

  for (const row of activeBreachedByLevelRaw) {
    const key = normalizeSupportLevelKey(row.support_level_id);
    ensureLevelEntry(key).activeBreached += row._count._all;
  }

  const orderedLevelKeys = [
    ...SUPPORT_LEVEL_ORDER,
    ...Array.from(bySupportLevelMap.keys()).filter(
      (k) => !SUPPORT_LEVEL_ORDER.includes(k),
    ),
  ];
  const bySupportLevel: Record<string, SupportLevelBreakdownEntry> = {};
  for (const key of orderedLevelKeys) {
    const entry = bySupportLevelMap.get(key);
    if (entry) bySupportLevel[key] = entry;
  }

  const byStatus: Record<string, number> = {};
  for (const row of byStatusRaw) {
    const label = row.status || "Unknown";
    byStatus[label] = (byStatus[label] || 0) + row._count._all;
  }

  const byPriority: Record<string, number> = {};
  for (const row of byPriorityRaw) {
    const label = priorityNameById.get(row.priority) || `Priority #${row.priority}`;
    byPriority[label] = (byPriority[label] || 0) + row._count._all;
  }

  const byCategory: Record<string, number> = {};
  for (const row of byCategoryRaw) {
    const label =
      row.category_id != null
        ? categoryNameById.get(row.category_id) || `Category #${row.category_id}`
        : "Uncategorized";
    byCategory[label] = (byCategory[label] || 0) + row._count._all;
  }

  const bySource: Record<string, number> = {};
  for (const row of bySourceRaw) {
    const label = (row.source || "Other").trim() || "Other";
    bySource[label] = (bySource[label] || 0) + row._count._all;
  }

  const bySlaStatus: Record<string, number> = {};
  for (const row of bySlaStatusRaw) {
    const label = (row.sla_status || "Within").trim() || "Within";
    bySlaStatus[label] = (bySlaStatus[label] || 0) + row._count._all;
  }

  // 3. Specific ticket number lookup (digits required, no false word matches!)
  let matchedTickets: any[] = [];
  if (parsed.ticketNumbers.length > 0) {
    const rawMatched = await prisma.tickets.findMany({
      where: {
        ...scopeWhere,
        OR: parsed.ticketNumbers.map((num) => ({
          ticket_number: { contains: num },
        })),
      },
      include: {
        sla_priority: {
          select: { priority: true, response_time_hours: true, resolution_time_hours: true },
        },
        agents_user: {
          select: { id: true, first_name: true, last_name: true, email: true },
        },
        customers: {
          select: {
            id: true,
            first_name: true,
            last_name: true,
            email: true,
            companies: { select: { company_name: true } },
          },
        },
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

    matchedTickets = rawMatched.map((t) => ({
      id: t.id,
      ticket_number: t.ticket_number,
      subject: t.subject,
      status: t.status,
      support_level: normalizeSupportLevelKey(t.support_level_id),
      support_level_raw: t.support_level_id || null,
      priority: t.sla_priority?.priority || "—",
      sla_status: t.sla_status || "Within",
      source: t.source || "—",
      category: t.categories?.category_name || "—",
      customer: t.customers
        ? `${t.customers.first_name || ""} ${t.customers.last_name || ""}`.trim() ||
          t.customers.email
        : t.customer_name || t.customer_email || "—",
      company: t.customers?.companies?.company_name || null,
      assigned_agent: t.agents_user
        ? `${t.agents_user.first_name || ""} ${t.agents_user.last_name || ""}`.trim()
        : "Unassigned",
      created_at: t.created_at,
      recent_comments: (t.ticket_comments || []).map((c: any) => ({
        by: c.ticket_comment_users
          ? `${c.ticket_comment_users.first_name || ""} ${c.ticket_comment_users.last_name || ""}`.trim()
          : c.ticket_comment_customers
            ? `${c.ticket_comment_customers.first_name || ""} ${c.ticket_comment_customers.last_name || ""}`.trim()
            : "System",
        is_internal: c.is_internal,
        created_at: c.created_at,
        text: String(c.comment_text || "")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 180),
      })),
    }));

    matchedTickets.forEach((t) => {
      links.push({
        label: `Open Ticket #${t.ticket_number}`,
        path: `/tickets/${t.id}`,
      });
    });
  }

  // 4. Match priority, category, agents, customers, and companies from real DB entities
  const consumedKeywords = new Set<string>();
  const matchedPriorityIds: number[] = [];
  const matchedPriorityNames: string[] = [];
  for (const cfg of slaConfigs) {
    if (cfg.priority && hasWholePhrase(qLower, cfg.priority)) {
      matchedPriorityIds.push(cfg.id);
      matchedPriorityNames.push(cfg.priority);
      cfg.priority
        .toLowerCase()
        .split(/\s+/)
        .forEach((w) => consumedKeywords.add(w));
    }
  }

  const matchedCategoryIds: number[] = [];
  const matchedCategoryNames: string[] = [];
  for (const cat of categories) {
    if (
      cat.category_name &&
      cat.category_name.trim().length >= 3 &&
      hasWholePhrase(qLower, cat.category_name)
    ) {
      matchedCategoryIds.push(cat.id);
      matchedCategoryNames.push(cat.category_name);
      cat.category_name
        .toLowerCase()
        .split(/\s+/)
        .forEach((w) => consumedKeywords.add(w));
    }
  }

  const isGenericPersonToken = (token: string): boolean => {
    if (!token) return true;
    const t = token.toLowerCase();
    return (
      AIVA_STOP_WORDS.has(t) ||
      t === "admin" ||
      t === "manager" ||
      t === "head" ||
      t === "desk" ||
      t === "help" ||
      t === "info" ||
      t === "mail" ||
      t === "sales"
    );
  };

  // Match explicit agent(s) by full name, email, or non-generic first/last name
  const mentionedUsers = allUsers.filter((u) => {
    const first = (u.first_name || "").trim().toLowerCase();
    const last = (u.last_name || "").trim().toLowerCase();
    const full = `${first} ${last}`.trim();
    const email = (u.email || "").trim().toLowerCase();
    if (email && qLower.includes(email)) return true;
    if (full.length >= 4 && !isGenericPersonToken(full) && hasWholePhrase(qLower, full)) {
      return true;
    }
    if (first.length >= 3 && !isGenericPersonToken(first) && hasWholePhrase(qLower, first)) {
      return true;
    }
    if (last.length >= 4 && !isGenericPersonToken(last) && hasWholePhrase(qLower, last)) {
      return true;
    }
    return false;
  });

  // Remaining search keywords for customer/company lookup or subject fallback
  const entitySearchTerms = parsed.subjectKeywords.filter(
    (w) => !consumedKeywords.has(w.toLowerCase()),
  );

  const geminiQueryLimit = Math.max(
    1,
    Math.min(Number(process.env.PRISMA_QUERY_LIMIT_FOR_GEMINI) || 10, 50),
  );

  // Match customers when relevant
  let matchedCustomers: any[] = [];
  const shouldSearchCustomers =
    parsed.isCustomerQuestion ||
    parsed.isCompanyQuestion ||
    parsed.isSupportHoursQuestion ||
    entitySearchTerms.length > 0;

  if (shouldSearchCustomers) {
    const custWhere: any = { is_active: true };
    if (!isPrivileged) {
      custWhere.tickets = { some: { assigned_agent_id: userId } };
    }
    if (
      entitySearchTerms.length > 0 &&
      !qLower.includes("top customer") &&
      !qLower.includes("most ticket")
    ) {
      custWhere.OR = entitySearchTerms.slice(0, 4).flatMap((term) => [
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
        total_ticket_limit: true,
        l1_support_applicable: true,
        l1_support_hours: true,
        l1_support_used_hours: true,
        companies: { select: { id: true, company_name: true } },
        _count: { select: { tickets: true } },
      },
      orderBy: { tickets: { _count: "desc" } },
    });

    if (
      parsed.isCustomerQuestion ||
      parsed.isSupportHoursQuestion ||
      (matchedCustomers.length > 0 && entitySearchTerms.length > 0)
    ) {
      matchedCustomers.slice(0, 3).forEach((c) => {
        if (parsed.isCustomerQuestion || parsed.isSupportHoursQuestion) {
          links.push({
            label: `Customer: ${`${c.first_name || ""} ${c.last_name || ""}`.trim() || c.email}`,
            path: `/customers/${c.id}`,
          });
        }
      });
    }
  }

  // Filter strictly matched customers/companies mentioned in the question
  const exactMatchedCustomer =
    entitySearchTerms.length > 0 && !parsed.isAgentQuestion
      ? matchedCustomers.find((c) => {
          const full = `${c.first_name || ""} ${c.last_name || ""}`.trim().toLowerCase();
          const first = (c.first_name || "").trim().toLowerCase();
          const email = (c.email || "").trim().toLowerCase();
          const comp = (c.companies?.company_name || "").trim().toLowerCase();
          return (
            (email && qLower.includes(email)) ||
            (full.length >= 4 && !isGenericPersonToken(full) && hasWholePhrase(qLower, full)) ||
            (comp.length >= 3 && !isGenericPersonToken(comp) && hasWholePhrase(qLower, comp)) ||
            (parsed.isCustomerQuestion &&
              first.length >= 3 &&
              !isGenericPersonToken(first) &&
              hasWholePhrase(qLower, first))
          );
        })
      : undefined;

  if (exactMatchedCustomer) {
    const names = [
      exactMatchedCustomer.first_name,
      exactMatchedCustomer.last_name,
      exactMatchedCustomer.email,
      exactMatchedCustomer.companies?.company_name,
    ];
    for (const n of names) {
      if (!n) continue;
      String(n)
        .toLowerCase()
        .split(/\s+/)
        .forEach((w) => consumedKeywords.add(w));
    }
  }

  // Only treat mentioned users as an agent ticket filter if:
  // - explicitly mentioned with agent context, OR
  // - matched user exists and isn't overridden by an exact customer match
  const matchedAgentForFilter =
    mentionedUsers.length === 1 && (!exactMatchedCustomer || parsed.isAgentQuestion)
      ? mentionedUsers[0]
      : undefined;

  if (matchedAgentForFilter) {
    [
      matchedAgentForFilter.first_name,
      matchedAgentForFilter.last_name,
      matchedAgentForFilter.email,
    ].forEach((n) => {
      if (!n) return;
      String(n)
        .toLowerCase()
        .split(/\s+/)
        .forEach((w) => consumedKeywords.add(w));
    });
  }

  const remainingSubjectKeywords = parsed.subjectKeywords.filter(
    (w) => !consumedKeywords.has(w.toLowerCase()),
  );

  // 5. Build exact combined ticket WHERE query whenever ANY filter applies
  const andConditions: any[] = [];
  const appliedFilters: string[] = [];

  if (Object.keys(scopeWhere).length > 0) {
    andConditions.push(scopeWhere);
  }

  if (parsed.supportLevels.length > 0) {
    const levelCond = buildLevelWhereCondition(parsed.supportLevels, rawValuesByLevel);
    if (levelCond) {
      andConditions.push(levelCond);
      appliedFilters.push(
        `Support Level: ${parsed.supportLevels.map((k) => `${k} (${getSupportLevelLabel(k)})`).join(", ")}`,
      );
    }
  }

  if (parsed.activeOnly) {
    andConditions.push({ status: { notIn: ACTIVE_EXCLUDED_STATUSES } });
    appliedFilters.push("Active only (excluding Resolved, Closed, Merged)");
  }

  if (parsed.statuses.length > 0) {
    andConditions.push({
      status:
        parsed.statuses.length === 1
          ? parsed.statuses[0]
          : { in: parsed.statuses },
    });
    appliedFilters.push(`Status: ${parsed.statuses.join(", ")}`);
  }

  if (parsed.reopenedOnly) {
    andConditions.push({ reopen_count: { not: null, gt: 0 } });
    appliedFilters.push("Reopened tickets");
  }

  if (parsed.slaStatuses.length > 0) {
    andConditions.push({
      sla_status:
        parsed.slaStatuses.length === 1
          ? parsed.slaStatuses[0]
          : { in: parsed.slaStatuses },
    });
    appliedFilters.push(`SLA Status: ${parsed.slaStatuses.join(", ")}`);
  }

  if (parsed.assignment === "unassigned") {
    andConditions.push({ assigned_agent_id: null });
    // Match Dashboard "Unassigned" convention unless user explicitly asked for resolved/closed
    if (parsed.statuses.length === 0 && !parsed.activeOnly) {
      andConditions.push({ status: { notIn: ["Resolved", "Closed"] } });
      appliedFilters.push("Unassigned (excluding Resolved, Closed)");
    } else {
      appliedFilters.push("Unassigned");
    }
  } else if (parsed.assignment === "mine") {
    andConditions.push({ assigned_agent_id: userId });
    appliedFilters.push(`Assigned to you (${user?.first_name || "Current User"})`);
  } else if (matchedAgentForFilter && isPrivileged) {
    andConditions.push({ assigned_agent_id: matchedAgentForFilter.id });
    appliedFilters.push(
      `Assigned Agent: ${`${matchedAgentForFilter.first_name} ${matchedAgentForFilter.last_name}`.trim()}`,
    );
  }

  if (exactMatchedCustomer) {
    const custConds: any[] = [{ customer_id: exactMatchedCustomer.id }];
    if (exactMatchedCustomer.email) {
      custConds.push({ customer_email: exactMatchedCustomer.email });
    }
    andConditions.push({ OR: custConds });
    const cLabel =
      `${exactMatchedCustomer.first_name || ""} ${exactMatchedCustomer.last_name || ""}`.trim() ||
      exactMatchedCustomer.email;
    appliedFilters.push(`Customer: ${cLabel}`);
  }

  if (matchedPriorityIds.length > 0) {
    andConditions.push({ priority: { in: matchedPriorityIds } });
    appliedFilters.push(`Priority: ${matchedPriorityNames.join(", ")}`);
  }

  if (matchedCategoryIds.length > 0) {
    andConditions.push({ category_id: { in: matchedCategoryIds } });
    appliedFilters.push(`Category / Support Type: ${matchedCategoryNames.join(", ")}`);
  }

  if (parsed.sources.length > 0) {
    andConditions.push({
      source:
        parsed.sources.length === 1 ? parsed.sources[0] : { in: parsed.sources },
    });
    appliedFilters.push(`Source: ${parsed.sources.join(", ")}`);
  }

  if (parsed.timeRange) {
    andConditions.push({
      [parsed.timeRange.field]: {
        gte: parsed.timeRange.start,
        lte: parsed.timeRange.end,
      },
    });
    appliedFilters.push(
      `Date (${parsed.timeRange.field}): ${parsed.timeRange.label}`,
    );
  }

  // Only add subject keyword filter if there are genuine unmatched keywords
  // (e.g., "printer tickets"), never for pure count/filter/support-hours queries.
  if (
    matchedTickets.length === 0 &&
    remainingSubjectKeywords.length > 0 &&
    !parsed.isSupportHoursQuestion &&
    !parsed.isCustomerQuestion &&
    !parsed.isAgentQuestion &&
    !parsed.isCompanyQuestion
  ) {
    andConditions.push({
      OR: remainingSubjectKeywords.slice(0, 3).map((kw) => ({
        subject: { contains: kw },
      })),
    });
    appliedFilters.push(`Subject contains: ${remainingSubjectKeywords.slice(0, 3).join(", ")}`);
  }

  let filteredQuery: FilteredQueryResult | null = null;
  if (matchedTickets.length === 0 && appliedFilters.length > 0) {
    const filterWhere =
      andConditions.length === 1 ? andConditions[0] : { AND: andConditions };

    const [
      exactCount,
      fqStatusRaw,
      fqLevelRaw,
      fqPriorityRaw,
      fqSlaRaw,
      fqActiveUnassigned,
      fqActiveBreached,
      fqSamples,
    ] = await Promise.all([
      prisma.tickets.count({ where: filterWhere }),
      prisma.tickets.groupBy({
        by: ["status"],
        where: filterWhere,
        _count: { _all: true },
      }),
      prisma.tickets.groupBy({
        by: ["support_level_id"],
        where: filterWhere,
        _count: { _all: true },
      }),
      prisma.tickets.groupBy({
        by: ["priority"],
        where: filterWhere,
        _count: { _all: true },
      }),
      prisma.tickets.groupBy({
        by: ["sla_status"],
        where: filterWhere,
        _count: { _all: true },
      }),
      prisma.tickets.count({
        where: {
          AND: [
            filterWhere,
            {
              assigned_agent_id: null,
              status: { notIn: ACTIVE_EXCLUDED_STATUSES },
            },
          ],
        },
      }),
      prisma.tickets.count({
        where: {
          AND: [
            filterWhere,
            {
              sla_status: "Breached",
              status: { notIn: ACTIVE_EXCLUDED_STATUSES },
            },
          ],
        },
      }),
      prisma.tickets.findMany({
        where: filterWhere,
        orderBy: { created_at: "desc" },
        take: geminiQueryLimit,
        select: {
          id: true,
          ticket_number: true,
          subject: true,
          status: true,
          support_level_id: true,
          sla_status: true,
          source: true,
          created_at: true,
          customer_name: true,
          customer_email: true,
          agents_user: { select: { first_name: true, last_name: true, email: true } },
          customers: { select: { first_name: true, last_name: true, email: true } },
          sla_priority: { select: { priority: true } },
          categories: { select: { category_name: true } },
        },
      }),
    ]);

    const statusBreakdown: Record<string, number> = {};
    for (const r of fqStatusRaw) {
      statusBreakdown[r.status || "Unknown"] = r._count._all;
    }

    const supportLevelBreakdown: Record<string, number> = {};
    for (const r of fqLevelRaw) {
      const k = normalizeSupportLevelKey(r.support_level_id);
      supportLevelBreakdown[k] = (supportLevelBreakdown[k] || 0) + r._count._all;
    }

    const priorityBreakdown: Record<string, number> = {};
    for (const r of fqPriorityRaw) {
      const pName = priorityNameById.get(r.priority) || `Priority #${r.priority}`;
      priorityBreakdown[pName] = (priorityBreakdown[pName] || 0) + r._count._all;
    }

    const slaBreakdown: Record<string, number> = {};
    for (const r of fqSlaRaw) {
      const sLabel = (r.sla_status || "Within").trim() || "Within";
      slaBreakdown[sLabel] = (slaBreakdown[sLabel] || 0) + r._count._all;
    }

    // If user asked for "Open" tickets without "only open", also compute exact New + Open (Dashboard Open KPI)
    let dashboardNewPlusOpenCount: number | undefined;
    let openOnlyCount: number | undefined;
    let newOnlyCount: number | undefined;
    if (
      parsed.statuses.length === 1 &&
      parsed.statuses[0] === "Open" &&
      !parsed.explicitOpenOnly
    ) {
      const nonStatusConds = andConditions.filter((c) => c.status !== "Open");
      const newAndOpenWhere = {
        AND: [...nonStatusConds, { status: { in: ["New", "Open"] } }],
      };
      const newOnlyWhere = {
        AND: [...nonStatusConds, { status: "New" }],
      };
      [dashboardNewPlusOpenCount, newOnlyCount] = await Promise.all([
        prisma.tickets.count({ where: newAndOpenWhere }),
        prisma.tickets.count({ where: newOnlyWhere }),
      ]);
      openOnlyCount = exactCount;
    }

    filteredQuery = {
      summary: appliedFilters.join(" | "),
      appliedFilters,
      exactCount,
      ...(dashboardNewPlusOpenCount !== undefined
        ? { dashboardNewPlusOpenCount, openOnlyCount, newOnlyCount }
        : {}),
      activeUnassignedCount: fqActiveUnassigned,
      activeBreachedCount: fqActiveBreached,
      statusBreakdown,
      supportLevelBreakdown,
      priorityBreakdown,
      slaBreakdown,
      sampleTickets: fqSamples.map(formatCompactTicket),
      truncated: exactCount > fqSamples.length,
    };

    if (exactCount > 0) {
      links.push({ label: "View Tickets", path: "/tickets" });
      fqSamples.slice(0, 3).forEach((t) => {
        links.push({
          label: `Ticket #${t.ticket_number}`,
          path: `/tickets/${t.id}`,
        });
      });
    }
  }

  // 6. Recent tickets only when no ticketNumber match and no filteredQuery
  const relevantTickets =
    matchedTickets.length > 0 || filteredQuery
      ? []
      : (
          await prisma.tickets.findMany({
            where: scopeWhere,
            orderBy: { created_at: "desc" },
            take: geminiQueryLimit,
            select: {
              id: true,
              ticket_number: true,
              subject: true,
              status: true,
              support_level_id: true,
              sla_status: true,
              source: true,
              created_at: true,
              customer_name: true,
              customer_email: true,
              agents_user: { select: { first_name: true, last_name: true, email: true } },
              customers: { select: { first_name: true, last_name: true, email: true } },
              sla_priority: { select: { priority: true } },
              categories: { select: { category_name: true } },
            },
          })
        ).map(formatCompactTicket);

  // 7. Agent workload (active + total counts)
  let matchedUsers: any[] = [];
  if (parsed.isAgentQuestion || mentionedUsers.length > 0) {
    const targetUsers = (
      mentionedUsers.length > 0 && !qLower.includes("workload") && !qLower.includes("performance")
        ? mentionedUsers
        : allUsers
    ).slice(0, geminiQueryLimit);

    const activeByAgent = await prisma.tickets.groupBy({
      by: ["assigned_agent_id"],
      where: {
        assigned_agent_id: { in: targetUsers.map((u) => u.id) },
        status: { notIn: ACTIVE_EXCLUDED_STATUSES },
      },
      _count: { _all: true },
    });
    const activeMap = new Map<number, number>();
    for (const row of activeByAgent) {
      if (row.assigned_agent_id) {
        activeMap.set(row.assigned_agent_id, row._count._all);
      }
    }

    matchedUsers = targetUsers.map((u) => ({
      id: u.id,
      name: `${u.first_name || ""} ${u.last_name || ""}`.trim(),
      email: u.email,
      role: u.user_role?.name || "Agent",
      department: u.user_department?.department_name || null,
      totalAssignedTickets: u._count?.agents_user || 0,
      activeAssignedTickets: activeMap.get(u.id) || 0,
    }));

    if (parsed.isAgentQuestion) {
      matchedUsers.slice(0, 3).forEach((u) => {
        links.push({
          label: `Agent: ${u.name}`,
          path: `/users/${u.id}`,
        });
      });
    }
  }

  const slaRules = parsed.isSlaQuestion
    ? slaConfigs
        .filter((r) => r.is_active !== false)
        .map((r) => ({
          priority: r.priority,
          response_time_hours: r.response_time_hours,
          resolution_time_hours: r.resolution_time_hours,
          business_hours_only: Boolean(r.business_hours_only),
        }))
    : [];

  return {
    currentUser: {
      name: `${user?.first_name || ""} ${user?.last_name || ""}`.trim() || "User",
      role: roleName || "Agent",
      scope: isPrivileged ? "Full Organization" : "Assigned Tickets",
    },
    parsed,
    metrics: {
      totalTickets,
      openStatusOnlyCount: openStatusCount,
      newStatusOnlyCount: newStatusCount,
      openPlusNewCount: openStatusCount + newStatusCount,
      inProgressCount,
      resolvedCount,
      closedCount,
      activeBreachedCount,
      totalBreachedCount,
      activeUnassignedCount,
      totalUnassignedCount,
      reopenedCount,
      createdToday: todayCount,
      createdYesterday: yesterdayCount,
      createdThisWeek: thisWeekCount,
      createdThisMonth: thisMonthCount,
      createdThisYear: yearCount,
      resolvedToday: resolvedTodayCount,
    },
    breakdowns: {
      bySupportLevel,
      byStatus,
      byPriority,
      byCategory,
      bySource,
      bySlaStatus,
    },
    filteredQuery,
    matchedTickets,
    relevantTickets,
    matchedCustomers: matchedCustomers.map((c) => ({
      id: c.id,
      name: `${c.first_name || ""} ${c.last_name || ""}`.trim() || c.email,
      email: c.email,
      company: c.companies?.company_name || null,
      ticketCount: c._count?.tickets || 0,
      totalTicketLimit: c.total_ticket_limit ?? null,
      l1SupportApplicable: c.l1_support_applicable ?? null,
      l1SupportHours: c.l1_support_hours ?? null,
      l1SupportUsedHours: c.l1_support_used_hours ?? null,
    })),
    matchedUsers,
    slaRules,
    links: links.slice(0, 5),
  };
}

function formatBreakdownLine(record: Record<string, number>): string {
  const entries = Object.entries(record).filter(([, count]) => count > 0);
  if (entries.length === 0) return "None";
  return entries
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `**${k}:** ${v}`)
    .join(" | ");
}

function buildFallbackAnswer(
  question: string,
  ctx: Awaited<ReturnType<typeof gatherTicketingContext>>,
): string {
  const lines: string[] = [];
  const { parsed } = ctx;

  // 1. Specific ticket number(s)
  if (ctx.matchedTickets.length > 0) {
    lines.push(
      `Here ${ctx.matchedTickets.length === 1 ? "is the ticket" : "are the matching tickets"} from the database:`,
    );
    for (const t of ctx.matchedTickets) {
      lines.push(
        `\n• **#${t.ticket_number}** — ${t.subject}\n  Status: **${t.status}** | Level: **${t.support_level}** (${getSupportLevelLabel(t.support_level)}) | Priority: **${t.priority}** | SLA: **${t.sla_status}**\n  Customer: ${t.customer}${t.company ? ` (${t.company})` : ""} | Assigned Agent: ${t.assigned_agent}`,
      );
      if (t.recent_comments?.length > 0 && t.recent_comments[0].text) {
        const snippet = t.recent_comments[0].text.slice(0, 140);
        lines.push(`  Latest update: "${snippet}${snippet.length >= 140 ? "..." : ""}"`);
      }
    }
    return lines.join("\n");
  }

  // 2. Customer L1 support hours / limit question
  if (parsed.isSupportHoursQuestion && ctx.matchedCustomers.length > 0) {
    lines.push("Here are the exact L1 support hours / limit details:");
    for (const c of ctx.matchedCustomers) {
      lines.push(
        `• **${c.name}**${c.company ? ` (${c.company})` : ""} — Tickets: **${c.ticketCount}**${c.totalTicketLimit != null ? ` / Limit: **${c.totalTicketLimit}**` : ""} | L1 Applicable: **${c.l1SupportApplicable || "—"}** | L1 Hours: **${c.l1SupportHours || "—"}** | Used: **${c.l1SupportUsedHours || "—"}**`,
      );
    }
    return lines.join("\n");
  }

  // 3. Exact filtered query (e.g. "how many L1 ticket have", "open breached L1 tickets", etc.)
  if (ctx.filteredQuery) {
    const fq = ctx.filteredQuery;
    lines.push(
      `There ${fq.exactCount === 1 ? "is" : "are"} **${fq.exactCount}** matching ticket${fq.exactCount === 1 ? "" : "s"} (${ctx.currentUser.scope}).`,
    );
    lines.push(`Filters: ${fq.appliedFilters.join(" · ")}`);

    if (fq.dashboardNewPlusOpenCount !== undefined) {
      lines.push(
        `\n• **Open (status only):** ${fq.openOnlyCount} | **New:** ${fq.newOnlyCount} | **New + Open (Dashboard Open):** ${fq.dashboardNewPlusOpenCount}`,
      );
    }

    if (fq.exactCount > 0) {
      lines.push(`• **Active Unassigned:** ${fq.activeUnassignedCount} | **Active SLA Breached:** ${fq.activeBreachedCount}`);
      if (Object.keys(fq.statusBreakdown).length > 0) {
        lines.push(`• **By Status:** ${formatBreakdownLine(fq.statusBreakdown)}`);
      }
      if (Object.keys(fq.supportLevelBreakdown).length > 1) {
        lines.push(`• **By Level:** ${formatBreakdownLine(fq.supportLevelBreakdown)}`);
      }
      if (Object.keys(fq.priorityBreakdown).length > 0) {
        lines.push(`• **By Priority:** ${formatBreakdownLine(fq.priorityBreakdown)}`);
      }
      if (fq.sampleTickets.length > 0) {
        lines.push(
          `\n**${fq.truncated ? `Latest ${fq.sampleTickets.length} of ${fq.exactCount}` : "Matching"} Tickets:**`,
        );
        for (const t of fq.sampleTickets) {
          lines.push(
            `• **#${t.ticket_number}** [${t.support_level}] (${t.status}, ${t.priority}, SLA: ${t.sla_status}) — ${t.subject} [Agent: ${t.assigned_agent}]`,
          );
        }
      }
    }
    return lines.join("\n");
  }

  // 4. Support level breakdown comparison
  if (parsed.isSupportLevelBreakdownQuestion) {
    lines.push(`Exact ticket counts by support level (${ctx.currentUser.scope}):`);
    for (const key of Object.keys(ctx.breakdowns.bySupportLevel)) {
      const entry = ctx.breakdowns.bySupportLevel[key];
      lines.push(
        `• **${entry.key} (${entry.label}):** **${entry.total}** total (**${entry.activeCount}** active, **${entry.activeUnassigned}** unassigned, **${entry.activeBreached}** SLA breached)`,
      );
    }
    return lines.join("\n");
  }

  // 5. SLA rules & summary
  if (parsed.isSlaQuestion && ctx.slaRules.length > 0) {
    lines.push(
      `Currently there are **${ctx.metrics.activeBreachedCount}** active SLA-breached tickets (**${ctx.metrics.totalBreachedCount}** total including closed/resolved).`,
    );
    lines.push("\n**Active SLA Policies:**");
    for (const rule of ctx.slaRules) {
      lines.push(
        `• **${rule.priority}**: First Response **${rule.response_time_hours}h**, Resolution **${rule.resolution_time_hours}h** (${rule.business_hours_only ? "Business Hours" : "24/7"})`,
      );
    }
    return lines.join("\n");
  }

  // 6. Customer lookup
  if ((parsed.isCustomerQuestion || parsed.isCompanyQuestion) && ctx.matchedCustomers.length > 0) {
    lines.push("Here are the matching customers and their exact ticket counts:");
    for (const c of ctx.matchedCustomers) {
      lines.push(
        `• **${c.name}** (${c.email}${c.company ? ` · ${c.company}` : ""}) — **${c.ticketCount}** tickets`,
      );
    }
    return lines.join("\n");
  }

  // 7. Agent workload lookup
  if (parsed.isAgentQuestion && ctx.matchedUsers.length > 0) {
    lines.push("Here are the matching users/agents and their assigned ticket counts:");
    for (const u of ctx.matchedUsers) {
      lines.push(
        `• **${u.name}** (${u.role}${u.department ? ` · ${u.department}` : ""}) — **${u.activeAssignedTickets}** active / **${u.totalAssignedTickets}** total assigned`,
      );
    }
    return lines.join("\n");
  }

  // 8. Complete live overview
  lines.push(
    `Here is the live ticketing overview (${ctx.currentUser.scope}):`,
    `• **Total Tickets:** ${ctx.metrics.totalTickets} (**${ctx.metrics.createdThisYear}** this year, **${ctx.metrics.createdThisMonth}** this month, **${ctx.metrics.createdToday}** today)`,
    `• **By Status:** ${formatBreakdownLine(ctx.breakdowns.byStatus)}`,
    `• **By Support Level:** ${Object.values(ctx.breakdowns.bySupportLevel)
      .map((e) => `**${e.key}:** ${e.total}`)
      .join(" | ")}`,
    `• **Active SLA Breached:** ${ctx.metrics.activeBreachedCount} (${ctx.metrics.totalBreachedCount} all-time) | **Active Unassigned:** ${ctx.metrics.activeUnassignedCount} | **Reopened:** ${ctx.metrics.reopenedCount}`,
  );

  if (ctx.relevantTickets.length > 0) {
    lines.push("\n**Recent Tickets:**");
    for (const t of ctx.relevantTickets) {
      lines.push(
        `• **#${t.ticket_number}** [${t.support_level}] (${t.status}, SLA: ${t.sla_status}) — ${t.subject} [Agent: ${t.assigned_agent}]`,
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
  const lastUserTurn = [...existingHistory]
    .reverse()
    .find((m) => m.role === "user")?.content;

  const ctx = await gatherTicketingContext(question, userId, lastUserTurn);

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

      const prompt = `You are Aiva, the concise, accurate AI assistant built into the DoubleClick IT Support Ticketing System.
Answer the user's question ONLY about the ticketing system (tickets, support levels, SLAs, users/agents, customers, companies, reports, workflows) using ONLY the verified Live Database Snapshot below.

STRICT ACCURACY RULES:
1. Every count, ticket number, status, support level, priority, percentage, and name MUST come verbatim from the snapshot below. Never estimate, guess, or invent numbers.
2. When \`filteredQuery\` is present, lead directly with \`filteredQuery.exactCount\` and summarize its exact breakdowns (\`statusBreakdown\`, \`supportLevelBreakdown\`, \`priorityBreakdown\`, \`slaBreakdown\`, \`activeUnassignedCount\`, \`activeBreachedCount\`).
3. NEVER count items in \`sampleTickets\` or \`relevantTickets\` to compute a total — those arrays are truncated previews. Always use \`filteredQuery.exactCount\`, \`breakdowns\`, or \`metrics\`.
4. Support levels: \`L1\` = L1 - Support, \`L2\` = L2 - Support, \`L3\` = L3 - Support, \`CR\` = Change Request, \`PR\` = Product Roadmap, \`OTHER\` = OT / empty / unset.
5. If \`filteredQuery.dashboardNewPlusOpenCount\` is present, clearly mention both Open status only (\`openOnlyCount\`) and New + Open (\`dashboardNewPlusOpenCount\`, which matches the Dashboard Open KPI).
6. If a count is 0, clearly state 0.
7. If the user asks something completely unrelated to ticketing or support operations, politely guide them back to ticketing topics.
8. Keep answers crisp and well-structured with bullet points when listing items.

Current User: ${ctx.currentUser.name} (${ctx.currentUser.role}, Scope: ${ctx.currentUser.scope})

Recent 24h Conversation:
${recentTurns || "(New conversation)"}

Live Database Snapshot:
${JSON.stringify({
  metrics: ctx.metrics,
  breakdowns: ctx.breakdowns,
  filteredQuery: ctx.filteredQuery,
  matchedTickets: ctx.matchedTickets,
  relevantTickets: ctx.relevantTickets,
  matchedCustomers: ctx.matchedCustomers,
  matchedUsers: ctx.matchedUsers,
  slaRules: ctx.slaRules,
})}

User Question: ${question}`;

      const geminiModel =
        (process.env.GEMINI_MODEL || "gemini-2.5-flash")
          .trim()
          .replace(/^['"]|['"]$/g, "") || "gemini-2.5-flash";

      const response = await ai.models.generateContent({
        model: geminiModel,
        contents: prompt,
      });

      const generated = response.text?.trim();
      if (generated) {
        // Safety net: if a filtered exact count was computed and Gemini omitted or contradicted it,
        // return the deterministic database answer so exact counts are always guaranteed.
        const countVerified =
          !ctx.filteredQuery || containsExactCount(generated, ctx.filteredQuery.exactCount);
        if (countVerified) {
          answerText = generated;
        } else {
          answerText = buildFallbackAnswer(question, ctx);
        }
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
