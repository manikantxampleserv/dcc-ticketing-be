import { Request, Response } from "express";
import prisma from "../../utils/prisma.config";
import { isPrivilegedRoleName } from "../../utils/rolePermissions";

/** Helpers */
function parseDateRange(query: Record<string, any>) {
  const rawTo = query.to ? new Date(String(query.to)) : new Date();
  const to = isNaN(rawTo.getTime()) ? new Date() : rawTo;
  const rawFrom = query.from
    ? new Date(String(query.from))
    : new Date(to.getTime() - 1000 * 60 * 60 * 24 * 30); // default 30 days
  let from = isNaN(rawFrom.getTime())
    ? new Date(to.getTime() - 1000 * 60 * 60 * 24 * 30)
    : rawFrom;
  if (from > to) {
    from = new Date(to.getTime() - 1000 * 60 * 60 * 24 * 30);
  }
  const maxSpanMs = 1000 * 60 * 60 * 24 * 366 * 2;
  if (to.getTime() - from.getTime() > maxSpanMs) {
    from = new Date(to.getTime() - maxSpanMs);
  }
  // normalize to start/end of day (UTC)
  from.setUTCHours(0, 0, 0, 0);
  to.setUTCHours(23, 59, 59, 999);
  return { from, to };
}

function msToMinutes(ms: number | null | undefined) {
  if (ms == null) return null;
  return ms / 1000 / 60;
}

function minutesToHuman(minutes: number | null) {
  if (minutes == null) return null;
  const m = Math.round(minutes);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  return `${h}h ${r}m`;
}

type MetricKey =
  | "first_response_time"
  | "resolution_time"
  | "tickets_count"
  | "sla_adherence";
type IntervalKey = "day" | "week" | "month";

function startOfUTCDay(d: Date) {
  return new Date(
    Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
  );
}

function addUTCInterval(d: Date, interval: IntervalKey, step = 1) {
  const res = new Date(d);
  if (interval === "day") res.setUTCDate(res.getUTCDate() + step);
  else if (interval === "week") res.setUTCDate(res.getUTCDate() + 7 * step);
  else if (interval === "month") res.setUTCMonth(res.getUTCMonth() + step);
  return res;
}

function isoDateKey(d: Date, interval: IntervalKey) {
  if (interval === "day") return d.toISOString().slice(0, 10);
  if (interval === "month")
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(
      2,
      "0",
    )}`;
  if (interval === "week") {
    const start = startOfUTCDay(d);
    return start.toISOString().slice(0, 10);
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Helper: determine scoping/filter based on req.user (auth) and optional req.query.user_id.
 * Returns:
 *  - filter: object to spread into prisma `where` for ticket queries (e.g. { assigned_agent_id: userId } or {} )
 *  - requestingUserId: number | null
 *  - isAdmin: boolean
 */
async function getUserScope(req: Request) {
  const authUser = (req as any).user;
  const authUserId = Number(authUser?.id);
  if (!Number.isInteger(authUserId) || authUserId <= 0) {
    return {
      filter: null,
      requestingUserId: null,
      isAdmin: false,
      error: "Authentication required",
    };
  }

  const currentUser = await prisma.users.findUnique({
    where: { id: authUserId },
    include: { user_role: true },
  });
  if (!currentUser || currentUser.is_active === false) {
    return {
      filter: null,
      requestingUserId: null,
      isAdmin: false,
      error: "Authenticated user not found",
    };
  }

  const callerIsAdmin = isPrivilegedRoleName(currentUser.user_role?.name);

  // Only privileged callers may inspect another user's dashboard via ?user_id=
  if (req.query.user_id) {
    const requestedId = Number(req.query.user_id);
    if (!Number.isInteger(requestedId) || requestedId <= 0) {
      return {
        filter: null,
        requestingUserId: null,
        isAdmin: false,
        error: "Invalid user_id",
      };
    }

    if (!callerIsAdmin && requestedId !== currentUser.id) {
      return {
        filter: { assigned_agent_id: currentUser.id },
        requestingUserId: currentUser.id,
        isAdmin: false,
        error: null,
      };
    }

    const targetUser =
      requestedId === currentUser.id
        ? currentUser
        : await prisma.users.findUnique({
            where: { id: requestedId },
            include: { user_role: true },
          });
    if (!targetUser) {
      return {
        filter: null,
        requestingUserId: null,
        isAdmin: false,
        error: "User not found",
      };
    }
    const targetIsAdmin = isPrivilegedRoleName(targetUser.user_role?.name);
    const filter = targetIsAdmin
      ? { is_deleted: false }
      : { assigned_agent_id: targetUser.id, is_deleted: false };
    return {
      filter,
      requestingUserId: targetUser.id,
      isAdmin: targetIsAdmin,
      error: null,
    };
  }

  const filter = callerIsAdmin
    ? { is_deleted: false }
    : { assigned_agent_id: currentUser.id, is_deleted: false };
  return {
    filter,
    requestingUserId: currentUser.id,
    isAdmin: callerIsAdmin,
    error: null,
  };
}

export const dashboardController = {
  async getTicketStatus(req: Request, res: Response): Promise<void> {
    try {
      const scope = await getUserScope(req);
      if (scope.error) {
        res.error(scope.error, 400);
        return;
      }
      const filter = scope.filter ?? {};

      // Count all tickets (scoped)
      const totalTickets = await prisma.tickets.count({
        where: filter,
      });

      const openTickets = await prisma.tickets.count({
        where: { ...filter, status: { in: ["New", "Open"] } },
      });
      const progressTickets = await prisma.tickets.count({
        where: { ...filter, status: "In Progress" },
      });
      const breachedTickets = await prisma.tickets.count({
        where: { ...filter, sla_status: "Breached" },
      });
      const reOpenedTickets = await prisma.tickets.count({
        where: {
          ...filter,
          reopen_count: {
            not: null,
            gt: 0,
          },
        },
      });

      const today = new Date();
      today.setUTCHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setUTCDate(today.getUTCDate() + 1);

      const resolvedToday = await prisma.tickets.count({
        where: {
          ...filter,
          status: "Resolved",
          // optionally limit by resolved_at within today:
          resolved_at: { gte: today, lt: tomorrow },
        },
      });
      const totalResolved = await prisma.tickets.count({
        where: {
          ...filter,
          status: "Resolved",
          // optionally limit by resolved_at within today:
          // resolved_at: { gte: today, lt: tomorrow }
        },
      });
      const totalUnAssigned = await prisma.tickets.count({
        where: {
          ...filter,
          status: {
            notIn: ["Resolved", "Closed"],
          },
          assigned_agent_id: null,
        },
      });

      res.success("Ticket status fetched successfully", {
        totalTickets,
        openTickets,
        resolvedToday,
        totalResolved,
        totalUnAssigned,
        progressTickets,
        breachedTickets,
        totalReOpenTicket: reOpenedTickets,
      });
    } catch (error: any) {
      res.error(error.message);
    }
  },

  async getAnaliticsData(req: Request, res: Response): Promise<void> {
    try {
      const { from, to } = parseDateRange(req.query);
      const scope = await getUserScope(req);
      if (scope.error) {
        res.error(scope.error, 400);
        return;
      }
      const filter = scope.filter ?? {};

      // include created_at in filter, plus scope filter
      const tickets = await prisma.tickets.findMany({
        where: {
          AND: [filter, { created_at: { gte: from, lte: to } }],
        },
        select: {
          id: true,
          created_at: true,
          first_response_at: true,
          resolved_at: true,
          closed_at: true,
          sla_deadline: true,
          sla_status: true,
          customer_satisfaction_rating: true,
          priority: true,
          status: true,
          source: true,
          assigned_agent_id: true,
          time_spent_minutes: true,
          customer_id: true,
          customer_name: true,
          customer_email: true,
          categories: { select: { category_name: true } },
          customers: { select: { id: true, first_name: true, last_name: true, email: true } },
        },
      });

      let frtSum = 0,
        frtCount = 0;
      let resSum = 0,
        resCount = 0;
      let slaWithin = 0,
        slaBreached = 0;
      let csatSum = 0,
        csatCount = 0;
      let openCount = 0,
        inProgressCount = 0,
        resolvedCount = 0,
        closedCount = 0,
        unassignedCount = 0,
        totalTimeSpentMinutes = 0;

      const statusMap = new Map<string, number>();
      const categoryMap = new Map<string, number>();
      const sourceMap = new Map<string, number>();
      const customerMap = new Map<
        string,
        {
          customerId: number | null;
          name: string;
          email: string | null;
          totalTickets: number;
          openTickets: number;
          resolvedTickets: number;
          slaBreached: number;
        }
      >();

      for (const t of tickets) {
        if (t.first_response_at && t.created_at) {
          const ms = t.first_response_at.getTime() - t.created_at.getTime();
          if (ms >= 0) {
            frtSum += msToMinutes(ms) ?? 0;
            frtCount++;
          }
        }

        const resolutionTimestamp = t.resolved_at || t.closed_at;
        if (resolutionTimestamp && t.created_at) {
          const ms = resolutionTimestamp.getTime() - t.created_at.getTime();
          if (ms >= 0) {
            resSum += msToMinutes(ms) ?? 0;
            resCount++;
          }
        }

        const slaLower = (t.sla_status || "").toLowerCase();
        if (slaLower === "breached") {
          slaBreached++;
        } else {
          slaWithin++;
        }

        if (
          typeof t.customer_satisfaction_rating === "number" &&
          t.customer_satisfaction_rating > 0
        ) {
          csatSum += t.customer_satisfaction_rating;
          csatCount++;
        }

        const st = t.status || "New";
        const stLower = st.toLowerCase();
        statusMap.set(st, (statusMap.get(st) || 0) + 1);
        if (stLower === "new" || stLower === "open") openCount++;
        else if (stLower === "in progress") inProgressCount++;
        else if (stLower === "resolved") resolvedCount++;
        else if (stLower === "closed") closedCount++;

        if (!t.assigned_agent_id && stLower !== "resolved" && stLower !== "closed") {
          unassignedCount++;
        }

        totalTimeSpentMinutes += Number(t.time_spent_minutes || 0);

        const catName = t.categories?.category_name || "Uncategorized";
        categoryMap.set(catName, (categoryMap.get(catName) || 0) + 1);

        const srcName = t.source || "Other";
        sourceMap.set(srcName, (sourceMap.get(srcName) || 0) + 1);

        const custId = t.customers?.id ?? t.customer_id ?? null;
        const custEmail = t.customers?.email || t.customer_email || null;
        const custName = t.customers
          ? `${t.customers.first_name || ""} ${t.customers.last_name || ""}`.trim()
          : t.customer_name || custEmail || "Unknown";
        const custKey = custId ? `id:${custId}` : custEmail ? `email:${custEmail.toLowerCase()}` : `name:${custName}`;
        if (!customerMap.has(custKey)) {
          customerMap.set(custKey, {
            customerId: custId,
            name: custName,
            email: custEmail,
            totalTickets: 0,
            openTickets: 0,
            resolvedTickets: 0,
            slaBreached: 0,
          });
        }
        const custEntry = customerMap.get(custKey)!;
        custEntry.totalTickets++;
        if (stLower === "resolved" || stLower === "closed") custEntry.resolvedTickets++;
        else custEntry.openTickets++;
        if (slaLower === "breached") custEntry.slaBreached++;
      }

      const slaTotal = tickets.length;
      const avgFirstResponseMinutes = frtCount ? frtSum / frtCount : 0;
      const avgResolutionMinutes = resCount ? resSum / resCount : 0;
      const avgResolutionHours = avgResolutionMinutes / 60;
      const slaAdherencePercent = slaTotal ? (slaWithin / slaTotal) * 100 : 100;
      const avgCsat = csatCount ? csatSum / csatCount : null;

      const toSortedBreakdown = (map: Map<string, number>) =>
        Array.from(map.entries())
          .map(([name, count]) => ({ name, count }))
          .sort((a, b) => b.count - a.count);

      const topCustomers = Array.from(customerMap.values())
        .sort((a, b) => b.totalTickets - a.totalTickets)
        .slice(0, 8);

      res.success("Ticket analitics fetched successfully", {
        range: { from: from.toISOString(), to: to.toISOString() },
        totals: {
          tickets_count: tickets.length,
          open_count: openCount,
          in_progress_count: inProgressCount,
          resolved_count: resolvedCount,
          closed_count: closedCount,
          unassigned_count: unassignedCount,
          breached_count: slaBreached,
          total_time_spent_minutes: totalTimeSpentMinutes,
        },
        first_response_time: {
          avg_minutes: Number(avgFirstResponseMinutes.toFixed(2)),
          human: minutesToHuman(avgFirstResponseMinutes),
          samples: frtCount,
        },
        resolution_time: {
          avg_minutes: Number(avgResolutionMinutes.toFixed(2)),
          avg_hours: Number(avgResolutionHours.toFixed(2)),
          human: minutesToHuman(avgResolutionMinutes),
          samples: resCount,
        },
        sla: {
          total_monitored: slaTotal,
          within_sla: slaWithin,
          breached_count: slaBreached,
          percent: Number(slaAdherencePercent.toFixed(2)),
        },
        customer_satisfaction: {
          avg_rating: avgCsat !== null ? Number(avgCsat.toFixed(2)) : null,
          samples: csatCount,
        },
        status_breakdown: toSortedBreakdown(statusMap),
        category_breakdown: toSortedBreakdown(categoryMap),
        source_breakdown: toSortedBreakdown(sourceMap),
        top_customers: topCustomers,
      });
    } catch (error: any) {
      res.error(error.message);
    }
  },

  async priorityDistribution(req: Request, res: Response): Promise<void> {
    try {
      const { from, to } = parseDateRange(req.query);
      const scope = await getUserScope(req);
      if (scope.error) {
        res.error(scope.error, 400);
        return;
      }
      const filter = scope.filter ?? {};

      // use groupBy with combined filter
      const counts = await prisma.tickets.groupBy({
        by: ["priority"],
        where: {
          AND: [filter, { created_at: { gte: from, lte: to } }],
        },
        _count: {
          priority: true,
        },
        orderBy: {
          _count: {
            priority: "desc",
          },
        },
      });

      const slaPriorities = await prisma.sla_configurations.findMany({
        where: {
          id: { in: counts.map((c) => c.priority) },
        },
      });

      const distribution = counts.map((r) => ({
        priority: r.priority,
        count: r._count.priority,
        priority_label:
          slaPriorities.find((sp) => sp.id === r.priority)?.priority ?? null,
      }));

      res.success("Ticket priority distribution successfully", {
        range: { from: from.toISOString(), to: to.toISOString() },
        distribution,
      });
    } catch (error: any) {
      res.error(error.message);
    }
  },

  async trendsData(req: Request, res: Response): Promise<void> {
    try {
      const metric = String(
        req.query.metric || "first_response_time",
      ) as MetricKey;
      const interval = String(req.query.interval || "day") as IntervalKey;
      const { from, to } = parseDateRange(req.query); // should return Date objects

      if (!["day", "week", "month"].includes(interval)) {
        res.status(400).json({
          error: "Only 'day', 'week' or 'month' intervals are supported.",
        });
        return;
      }

      const scope = await getUserScope(req);
      if (scope.error) {
        res.error(scope.error, 400);
        return;
      }
      const filter = scope.filter ?? {};

      // fetch needed fields from DB for date range + scope
      const tickets = await prisma.tickets.findMany({
        where: {
          AND: [filter, { created_at: { gte: from, lte: to } }],
        },
        select: {
          id: true,
          created_at: true,
          first_response_at: true,
          resolved_at: true,
          closed_at: true,
          sla_deadline: true,
          sla_status: true,
        },
      });

      // Build the buckets based on chosen interval, all in UTC
      const buckets: string[] = [];
      const bucketMap = new Map<string, typeof tickets>();
      for (
        let d = startOfUTCDay(new Date(from));
        d <= to;
        d = addUTCInterval(d, interval, 1)
      ) {
        const key = isoDateKey(d, interval);
        buckets.push(key);
        bucketMap.set(key, []);
      }

      // assign tickets to buckets (using created_at)
      for (const t of tickets) {
        if (!t.created_at) continue;
        const bucketDate = startOfUTCDay(new Date(t.created_at));
        const key = isoDateKey(bucketDate, interval);
        if (!bucketMap.has(key)) continue;
        (bucketMap.get(key) as any).push(t);
      }

      // compute series
      const series = buckets.map((bucketKey) => {
        const bucket = (bucketMap.get(bucketKey) as any) || [];
        let value: number | null = null;

        if (metric === "first_response_time") {
          let sum = 0,
            cnt = 0;
          for (const t of bucket) {
            if (t.first_response_at && t.created_at) {
              const ms = t.first_response_at.getTime() - t.created_at.getTime();
              if (ms >= 0) {
                sum += msToMinutes(ms) ?? 0;
                cnt++;
              }
            }
          }
          value = cnt ? sum / cnt : null;
        } else if (metric === "resolution_time") {
          let sum = 0,
            cnt = 0;
          for (const t of bucket) {
            const resTs = t.resolved_at || t.closed_at;
            if (resTs && t.created_at) {
              const ms = resTs.getTime() - t.created_at.getTime();
              if (ms >= 0) {
                sum += (msToMinutes(ms) ?? 0) / 60; // hours for clean trend display
                cnt++;
              }
            }
          }
          value = cnt ? sum / cnt : null;
        } else if (metric === "tickets_count") {
          value = bucket.length;
        } else if (metric === "sla_adherence") {
          const monitored = bucket.length;
          let within = 0;
          for (const t of bucket) {
            if ((t.sla_status || "").toLowerCase() !== "breached") {
              within++;
            }
          }
          value = monitored ? (within / monitored) * 100 : null;
        } else {
          value = null;
        }

        return {
          date: bucketKey,
          value: value === null ? null : Number(value.toFixed(2)),
        };
      });

      // respond
      res.status(200).json({
        success: true,
        data: {
          metric,
          interval,
          range: { from: from.toISOString(), to: to.toISOString() },
          series,
        },
        message: "Ticket trends fetched successfully",
      });
    } catch (err: any) {
      console.error("trendsData error", err);
      res
        .status(500)
        .json({ success: false, error: err.message ?? "Internal error" });
    }
  },

  async hourlyTickets(req: Request, res: Response): Promise<void> {
    try {
      const { from, to } = parseDateRange(req.query); // should return Date objects

      const scope = await getUserScope(req);
      if (scope.error) {
        res.error(scope.error, 400);
        return;
      }
      const filter = scope.filter ?? {};

      // fetch only created_at for tickets in range + scope
      const tickets = await prisma.tickets.findMany({
        where: {
          AND: [filter, { created_at: { gte: from, lte: to } }],
        },
        select: { created_at: true },
      });

      // initialize 0-23 buckets
      const buckets = new Array(24).fill(0);

      // Use server-side UTC hour to avoid timezone surprises.
      for (const t of tickets) {
        if (!t.created_at) continue;
        const hour = t.created_at.getUTCHours(); // 0..23
        buckets[hour] = (buckets[hour] ?? 0) + 1;
      }

      // map to series
      const series = buckets.map((count, hour) => ({ hour, count }));

      res.status(200).json({
        success: true,
        data: {
          range: { from: from.toISOString(), to: to.toISOString() },
          series,
        },
        message: "Hourly ticket volume fetched",
      });
    } catch (err: any) {
      console.error("hourlyTickets error", err);
      res
        .status(500)
        .json({ success: false, error: err.message ?? "Internal error" });
    }
  },

  async agentsPerformance(req: Request, res: Response): Promise<void> {
    try {
      const { from, to } = parseDateRange(req.query); // expects parseDateRange to give Date objects

      const scope = await getUserScope(req);
      if (scope.error) {
        res.error(scope.error, 400);
        return;
      }
      const filter = scope.filter ?? {};

      // 1) fetch tickets in range that have an assigned agent (and respect scope)
      const tickets = await prisma.tickets.findMany({
        where: {
          AND: [
            filter,
            { created_at: { gte: from, lte: to } },
            { assigned_agent_id: { not: null } },
          ],
        },
        select: {
          id: true,
          assigned_agent_id: true,
          status: true,
          sla_status: true,
          time_spent_minutes: true,
          created_at: true,
          first_response_at: true,
          resolved_at: true,
          closed_at: true,
          sla_deadline: true,
          customer_satisfaction_rating: true,
        },
      });

      // 2) aggregate per agent in memory
      type AgentAgg = {
        agentId: number;
        totalTickets: number;
        openTickets: number;
        inProgressTickets: number;
        resolvedTickets: number;
        sumResolutionHours: number;
        resolutionCount: number;
        sumFRTMinutes: number;
        frtCount: number;
        slaWithin: number;
        slaBreached: number;
        sumCustSat: number;
        custSatCount: number;
        timeSpentMinutes: number;
      };

      const map = new Map<number, AgentAgg>();

      for (const t of tickets) {
        const agentId = t.assigned_agent_id as number;
        if (!map.has(agentId)) {
          map.set(agentId, {
            agentId,
            totalTickets: 0,
            openTickets: 0,
            inProgressTickets: 0,
            resolvedTickets: 0,
            sumResolutionHours: 0,
            resolutionCount: 0,
            sumFRTMinutes: 0,
            frtCount: 0,
            slaWithin: 0,
            slaBreached: 0,
            sumCustSat: 0,
            custSatCount: 0,
            timeSpentMinutes: 0,
          });
        }
        const agg = map.get(agentId)!;
        agg.totalTickets++;
        agg.timeSpentMinutes += Number(t.time_spent_minutes || 0);

        const stLower = (t.status || "").toLowerCase();
        if (stLower === "resolved" || stLower === "closed") {
          agg.resolvedTickets++;
        } else if (stLower === "in progress") {
          agg.inProgressTickets++;
        } else {
          agg.openTickets++;
        }

        const resTs = t.resolved_at || t.closed_at;
        if (resTs && t.created_at) {
          const diffMs = resTs.getTime() - t.created_at.getTime();
          if (diffMs >= 0) {
            agg.sumResolutionHours += diffMs / (1000 * 60 * 60);
            agg.resolutionCount++;
          }
        }

        if (t.first_response_at && t.created_at) {
          const diffMs = t.first_response_at.getTime() - t.created_at.getTime();
          if (diffMs >= 0) {
            agg.sumFRTMinutes += diffMs / (1000 * 60);
            agg.frtCount++;
          }
        }

        if ((t.sla_status || "").toLowerCase() === "breached") {
          agg.slaBreached++;
        } else {
          agg.slaWithin++;
        }

        if (
          typeof t.customer_satisfaction_rating === "number" &&
          t.customer_satisfaction_rating > 0
        ) {
          agg.sumCustSat += t.customer_satisfaction_rating;
          agg.custSatCount++;
        }
      }

      // 3) fetch agent user profiles & comment counts for agentIds
      const agentIds = Array.from(map.keys());
      const [users, commentCounts] = agentIds.length
        ? await Promise.all([
            prisma.users.findMany({
              where: { id: { in: agentIds } },
              select: {
                id: true,
                first_name: true,
                last_name: true,
                email: true,
                username: true,
                user_role: { select: { name: true } },
                user_department: { select: { department_name: true } },
              },
            }),
            prisma.ticket_comments.groupBy({
              by: ["user_id"],
              where: {
                user_id: { in: agentIds },
                created_at: { gte: from, lte: to },
              },
              _count: { user_id: true },
            }),
          ])
        : [[], []];

      const commentMap = new Map<number, number>();
      commentCounts.forEach((c: any) => {
        if (c.user_id) commentMap.set(c.user_id, c._count.user_id);
      });

      // 4) build response objects
      const result = agentIds.map((agentId) => {
        const agg = map.get(agentId)!;
        const user = users.find((u) => u.id === agentId);
        const avgResolutionTime = agg.resolutionCount
          ? Number((agg.sumResolutionHours / agg.resolutionCount).toFixed(2))
          : 0;
        const avgResponseTime = agg.frtCount
          ? Number((agg.sumFRTMinutes / agg.frtCount).toFixed(2))
          : 0;
        const slaCompliance = agg.totalTickets
          ? Number(((agg.slaWithin / agg.totalTickets) * 100).toFixed(1))
          : 100;
        const resolutionRate = agg.totalTickets
          ? Number(((agg.resolvedTickets / agg.totalTickets) * 100).toFixed(1))
          : 0;
        const customerSatisfaction = agg.custSatCount
          ? Number((agg.sumCustSat / agg.custSatCount).toFixed(2))
          : null;
        const csatScore = customerSatisfaction !== null ? (customerSatisfaction / 5) * 100 : slaCompliance;
        const performanceScore = Math.round(
          slaCompliance * 0.45 + resolutionRate * 0.35 + csatScore * 0.2,
        );

        return {
          agentId,
          name: user
            ? `${user.first_name} ${user.last_name}`.trim() || user.username
            : `Agent ${agentId}`,
          email: user?.email ?? null,
          role: user?.user_role?.name ?? null,
          department: user?.user_department?.department_name ?? null,
          totalTickets: agg.totalTickets,
          openTickets: agg.openTickets,
          inProgressTickets: agg.inProgressTickets,
          resolvedTickets: agg.resolvedTickets,
          slaBreached: agg.slaBreached,
          resolutionRate,
          avgResolutionTime,
          avgResponseTime,
          slaCompliance,
          customerSatisfaction,
          timeSpentMinutes: agg.timeSpentMinutes,
          commentsCount: commentMap.get(agentId) ?? 0,
          performanceScore,
        };
      });

      // optionally sort by totalTickets desc
      result.sort((a, b) => b.totalTickets - a.totalTickets);

      res.status(200).json({
        success: true,
        data: {
          range: { from: from.toISOString(), to: to.toISOString() },
          agents: result,
        },
        message: "Agent performance fetched",
      });
    } catch (err: any) {
      console.error("agentsPerformance error", err);
      res
        .status(500)
        .json({ success: false, error: err.message ?? "Internal error" });
    }
  },
};
