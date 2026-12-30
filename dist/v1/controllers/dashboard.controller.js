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
exports.dashboardController = void 0;
const prisma_config_1 = __importDefault(require("../../utils/prisma.config"));
const rolePermissions_1 = require("../../utils/rolePermissions");
/** Helpers */
function parseDateRange(query) {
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
function msToMinutes(ms) {
    if (ms == null)
        return null;
    return ms / 1000 / 60;
}
function minutesToHuman(minutes) {
    if (minutes == null)
        return null;
    const m = Math.round(minutes);
    if (m < 60)
        return `${m}m`;
    const h = Math.floor(m / 60);
    const r = m % 60;
    return `${h}h ${r}m`;
}
function startOfUTCDay(d) {
    return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
function addUTCInterval(d, interval, step = 1) {
    const res = new Date(d);
    if (interval === "day")
        res.setUTCDate(res.getUTCDate() + step);
    else if (interval === "week")
        res.setUTCDate(res.getUTCDate() + 7 * step);
    else if (interval === "month")
        res.setUTCMonth(res.getUTCMonth() + step);
    return res;
}
function isoDateKey(d, interval) {
    if (interval === "day")
        return d.toISOString().slice(0, 10);
    if (interval === "month")
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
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
function getUserScope(req) {
    return __awaiter(this, void 0, void 0, function* () {
        var _a, _b;
        const authUser = req.user;
        const authUserId = Number(authUser === null || authUser === void 0 ? void 0 : authUser.id);
        if (!Number.isInteger(authUserId) || authUserId <= 0) {
            return {
                filter: null,
                requestingUserId: null,
                isAdmin: false,
                error: "Authentication required",
            };
        }
        const currentUser = yield prisma_config_1.default.users.findUnique({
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
        const callerIsAdmin = (0, rolePermissions_1.isPrivilegedRoleName)((_a = currentUser.user_role) === null || _a === void 0 ? void 0 : _a.name);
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
            const targetUser = requestedId === currentUser.id
                ? currentUser
                : yield prisma_config_1.default.users.findUnique({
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
            const targetIsAdmin = (0, rolePermissions_1.isPrivilegedRoleName)((_b = targetUser.user_role) === null || _b === void 0 ? void 0 : _b.name);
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
    });
}
exports.dashboardController = {
    getTicketStatus(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                const scope = yield getUserScope(req);
                if (scope.error) {
                    res.error(scope.error, 400);
                    return;
                }
                const filter = (_a = scope.filter) !== null && _a !== void 0 ? _a : {};
                // Count all tickets (scoped)
                const totalTickets = yield prisma_config_1.default.tickets.count({
                    where: filter,
                });
                const openTickets = yield prisma_config_1.default.tickets.count({
                    where: Object.assign(Object.assign({}, filter), { status: { in: ["New", "Open"] } }),
                });
                const progressTickets = yield prisma_config_1.default.tickets.count({
                    where: Object.assign(Object.assign({}, filter), { status: "In Progress" }),
                });
                const breachedTickets = yield prisma_config_1.default.tickets.count({
                    where: Object.assign(Object.assign({}, filter), { sla_status: "Breached" }),
                });
                const reOpenedTickets = yield prisma_config_1.default.tickets.count({
                    where: Object.assign(Object.assign({}, filter), { reopen_count: {
                            not: null,
                            gt: 0,
                        } }),
                });
                const today = new Date();
                today.setUTCHours(0, 0, 0, 0);
                const tomorrow = new Date(today);
                tomorrow.setUTCDate(today.getUTCDate() + 1);
                const resolvedToday = yield prisma_config_1.default.tickets.count({
                    where: Object.assign(Object.assign({}, filter), { status: "Resolved", 
                        // optionally limit by resolved_at within today:
                        resolved_at: { gte: today, lt: tomorrow } }),
                });
                const totalResolved = yield prisma_config_1.default.tickets.count({
                    where: Object.assign(Object.assign({}, filter), { status: "Resolved" }),
                });
                const totalUnAssigned = yield prisma_config_1.default.tickets.count({
                    where: Object.assign(Object.assign({}, filter), { status: {
                            notIn: ["Resolved", "Closed"],
                        }, assigned_agent_id: null }),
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
            }
            catch (error) {
                res.error(error.message);
            }
        });
    },
    getAnaliticsData(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e, _f, _g, _h;
            try {
                const { from, to } = parseDateRange(req.query);
                const scope = yield getUserScope(req);
                if (scope.error) {
                    res.error(scope.error, 400);
                    return;
                }
                const filter = (_a = scope.filter) !== null && _a !== void 0 ? _a : {};
                // include created_at in filter, plus scope filter
                const tickets = yield prisma_config_1.default.tickets.findMany({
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
                let frtSum = 0, frtCount = 0;
                let resSum = 0, resCount = 0;
                let slaWithin = 0, slaBreached = 0;
                let csatSum = 0, csatCount = 0;
                let openCount = 0, inProgressCount = 0, resolvedCount = 0, closedCount = 0, unassignedCount = 0, totalTimeSpentMinutes = 0;
                const statusMap = new Map();
                const categoryMap = new Map();
                const sourceMap = new Map();
                const customerMap = new Map();
                for (const t of tickets) {
                    if (t.first_response_at && t.created_at) {
                        const ms = t.first_response_at.getTime() - t.created_at.getTime();
                        if (ms >= 0) {
                            frtSum += (_b = msToMinutes(ms)) !== null && _b !== void 0 ? _b : 0;
                            frtCount++;
                        }
                    }
                    const resolutionTimestamp = t.resolved_at || t.closed_at;
                    if (resolutionTimestamp && t.created_at) {
                        const ms = resolutionTimestamp.getTime() - t.created_at.getTime();
                        if (ms >= 0) {
                            resSum += (_c = msToMinutes(ms)) !== null && _c !== void 0 ? _c : 0;
                            resCount++;
                        }
                    }
                    const slaLower = (t.sla_status || "").toLowerCase();
                    if (slaLower === "breached") {
                        slaBreached++;
                    }
                    else {
                        slaWithin++;
                    }
                    if (typeof t.customer_satisfaction_rating === "number" &&
                        t.customer_satisfaction_rating > 0) {
                        csatSum += t.customer_satisfaction_rating;
                        csatCount++;
                    }
                    const st = t.status || "New";
                    const stLower = st.toLowerCase();
                    statusMap.set(st, (statusMap.get(st) || 0) + 1);
                    if (stLower === "new" || stLower === "open")
                        openCount++;
                    else if (stLower === "in progress")
                        inProgressCount++;
                    else if (stLower === "resolved")
                        resolvedCount++;
                    else if (stLower === "closed")
                        closedCount++;
                    if (!t.assigned_agent_id && stLower !== "resolved" && stLower !== "closed") {
                        unassignedCount++;
                    }
                    totalTimeSpentMinutes += Number(t.time_spent_minutes || 0);
                    const catName = ((_d = t.categories) === null || _d === void 0 ? void 0 : _d.category_name) || "Uncategorized";
                    categoryMap.set(catName, (categoryMap.get(catName) || 0) + 1);
                    const srcName = t.source || "Other";
                    sourceMap.set(srcName, (sourceMap.get(srcName) || 0) + 1);
                    const custId = (_g = (_f = (_e = t.customers) === null || _e === void 0 ? void 0 : _e.id) !== null && _f !== void 0 ? _f : t.customer_id) !== null && _g !== void 0 ? _g : null;
                    const custEmail = ((_h = t.customers) === null || _h === void 0 ? void 0 : _h.email) || t.customer_email || null;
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
                    const custEntry = customerMap.get(custKey);
                    custEntry.totalTickets++;
                    if (stLower === "resolved" || stLower === "closed")
                        custEntry.resolvedTickets++;
                    else
                        custEntry.openTickets++;
                    if (slaLower === "breached")
                        custEntry.slaBreached++;
                }
                const slaTotal = tickets.length;
                const avgFirstResponseMinutes = frtCount ? frtSum / frtCount : 0;
                const avgResolutionMinutes = resCount ? resSum / resCount : 0;
                const avgResolutionHours = avgResolutionMinutes / 60;
                const slaAdherencePercent = slaTotal ? (slaWithin / slaTotal) * 100 : 100;
                const avgCsat = csatCount ? csatSum / csatCount : null;
                const toSortedBreakdown = (map) => Array.from(map.entries())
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
            }
            catch (error) {
                res.error(error.message);
            }
        });
    },
    priorityDistribution(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                const { from, to } = parseDateRange(req.query);
                const scope = yield getUserScope(req);
                if (scope.error) {
                    res.error(scope.error, 400);
                    return;
                }
                const filter = (_a = scope.filter) !== null && _a !== void 0 ? _a : {};
                // use groupBy with combined filter
                const counts = yield prisma_config_1.default.tickets.groupBy({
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
                const slaPriorities = yield prisma_config_1.default.sla_configurations.findMany({
                    where: {
                        id: { in: counts.map((c) => c.priority) },
                    },
                });
                const distribution = counts.map((r) => {
                    var _a, _b;
                    return ({
                        priority: r.priority,
                        count: r._count.priority,
                        priority_label: (_b = (_a = slaPriorities.find((sp) => sp.id === r.priority)) === null || _a === void 0 ? void 0 : _a.priority) !== null && _b !== void 0 ? _b : null,
                    });
                });
                res.success("Ticket priority distribution successfully", {
                    range: { from: from.toISOString(), to: to.toISOString() },
                    distribution,
                });
            }
            catch (error) {
                res.error(error.message);
            }
        });
    },
    trendsData(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            try {
                const metric = String(req.query.metric || "first_response_time");
                const interval = String(req.query.interval || "day");
                const { from, to } = parseDateRange(req.query); // should return Date objects
                if (!["day", "week", "month"].includes(interval)) {
                    res.status(400).json({
                        error: "Only 'day', 'week' or 'month' intervals are supported.",
                    });
                    return;
                }
                const scope = yield getUserScope(req);
                if (scope.error) {
                    res.error(scope.error, 400);
                    return;
                }
                const filter = (_a = scope.filter) !== null && _a !== void 0 ? _a : {};
                // fetch needed fields from DB for date range + scope
                const tickets = yield prisma_config_1.default.tickets.findMany({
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
                const buckets = [];
                const bucketMap = new Map();
                for (let d = startOfUTCDay(new Date(from)); d <= to; d = addUTCInterval(d, interval, 1)) {
                    const key = isoDateKey(d, interval);
                    buckets.push(key);
                    bucketMap.set(key, []);
                }
                // assign tickets to buckets (using created_at)
                for (const t of tickets) {
                    if (!t.created_at)
                        continue;
                    const bucketDate = startOfUTCDay(new Date(t.created_at));
                    const key = isoDateKey(bucketDate, interval);
                    if (!bucketMap.has(key))
                        continue;
                    bucketMap.get(key).push(t);
                }
                // compute series
                const series = buckets.map((bucketKey) => {
                    var _a, _b;
                    const bucket = bucketMap.get(bucketKey) || [];
                    let value = null;
                    if (metric === "first_response_time") {
                        let sum = 0, cnt = 0;
                        for (const t of bucket) {
                            if (t.first_response_at && t.created_at) {
                                const ms = t.first_response_at.getTime() - t.created_at.getTime();
                                if (ms >= 0) {
                                    sum += (_a = msToMinutes(ms)) !== null && _a !== void 0 ? _a : 0;
                                    cnt++;
                                }
                            }
                        }
                        value = cnt ? sum / cnt : null;
                    }
                    else if (metric === "resolution_time") {
                        let sum = 0, cnt = 0;
                        for (const t of bucket) {
                            const resTs = t.resolved_at || t.closed_at;
                            if (resTs && t.created_at) {
                                const ms = resTs.getTime() - t.created_at.getTime();
                                if (ms >= 0) {
                                    sum += ((_b = msToMinutes(ms)) !== null && _b !== void 0 ? _b : 0) / 60; // hours for clean trend display
                                    cnt++;
                                }
                            }
                        }
                        value = cnt ? sum / cnt : null;
                    }
                    else if (metric === "tickets_count") {
                        value = bucket.length;
                    }
                    else if (metric === "sla_adherence") {
                        const monitored = bucket.length;
                        let within = 0;
                        for (const t of bucket) {
                            if ((t.sla_status || "").toLowerCase() !== "breached") {
                                within++;
                            }
                        }
                        value = monitored ? (within / monitored) * 100 : null;
                    }
                    else {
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
            }
            catch (err) {
                console.error("trendsData error", err);
                res
                    .status(500)
                    .json({ success: false, error: (_b = err.message) !== null && _b !== void 0 ? _b : "Internal error" });
            }
        });
    },
    hourlyTickets(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c;
            try {
                const { from, to } = parseDateRange(req.query); // should return Date objects
                const scope = yield getUserScope(req);
                if (scope.error) {
                    res.error(scope.error, 400);
                    return;
                }
                const filter = (_a = scope.filter) !== null && _a !== void 0 ? _a : {};
                // fetch only created_at for tickets in range + scope
                const tickets = yield prisma_config_1.default.tickets.findMany({
                    where: {
                        AND: [filter, { created_at: { gte: from, lte: to } }],
                    },
                    select: { created_at: true },
                });
                // initialize 0-23 buckets
                const buckets = new Array(24).fill(0);
                // Use server-side UTC hour to avoid timezone surprises.
                for (const t of tickets) {
                    if (!t.created_at)
                        continue;
                    const hour = t.created_at.getUTCHours(); // 0..23
                    buckets[hour] = ((_b = buckets[hour]) !== null && _b !== void 0 ? _b : 0) + 1;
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
            }
            catch (err) {
                console.error("hourlyTickets error", err);
                res
                    .status(500)
                    .json({ success: false, error: (_c = err.message) !== null && _c !== void 0 ? _c : "Internal error" });
            }
        });
    },
    agentsPerformance(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b;
            try {
                const { from, to } = parseDateRange(req.query); // expects parseDateRange to give Date objects
                const scope = yield getUserScope(req);
                if (scope.error) {
                    res.error(scope.error, 400);
                    return;
                }
                const filter = (_a = scope.filter) !== null && _a !== void 0 ? _a : {};
                // 1) fetch tickets in range that have an assigned agent (and respect scope)
                const tickets = yield prisma_config_1.default.tickets.findMany({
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
                const map = new Map();
                for (const t of tickets) {
                    const agentId = t.assigned_agent_id;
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
                    const agg = map.get(agentId);
                    agg.totalTickets++;
                    agg.timeSpentMinutes += Number(t.time_spent_minutes || 0);
                    const stLower = (t.status || "").toLowerCase();
                    if (stLower === "resolved" || stLower === "closed") {
                        agg.resolvedTickets++;
                    }
                    else if (stLower === "in progress") {
                        agg.inProgressTickets++;
                    }
                    else {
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
                    }
                    else {
                        agg.slaWithin++;
                    }
                    if (typeof t.customer_satisfaction_rating === "number" &&
                        t.customer_satisfaction_rating > 0) {
                        agg.sumCustSat += t.customer_satisfaction_rating;
                        agg.custSatCount++;
                    }
                }
                // 3) fetch agent user profiles & comment counts for agentIds
                const agentIds = Array.from(map.keys());
                const [users, commentCounts] = agentIds.length
                    ? yield Promise.all([
                        prisma_config_1.default.users.findMany({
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
                        prisma_config_1.default.ticket_comments.groupBy({
                            by: ["user_id"],
                            where: {
                                user_id: { in: agentIds },
                                created_at: { gte: from, lte: to },
                            },
                            _count: { user_id: true },
                        }),
                    ])
                    : [[], []];
                const commentMap = new Map();
                commentCounts.forEach((c) => {
                    if (c.user_id)
                        commentMap.set(c.user_id, c._count.user_id);
                });
                // 4) build response objects
                const result = agentIds.map((agentId) => {
                    var _a, _b, _c, _d, _e, _f;
                    const agg = map.get(agentId);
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
                    const performanceScore = Math.round(slaCompliance * 0.45 + resolutionRate * 0.35 + csatScore * 0.2);
                    return {
                        agentId,
                        name: user
                            ? `${user.first_name} ${user.last_name}`.trim() || user.username
                            : `Agent ${agentId}`,
                        email: (_a = user === null || user === void 0 ? void 0 : user.email) !== null && _a !== void 0 ? _a : null,
                        role: (_c = (_b = user === null || user === void 0 ? void 0 : user.user_role) === null || _b === void 0 ? void 0 : _b.name) !== null && _c !== void 0 ? _c : null,
                        department: (_e = (_d = user === null || user === void 0 ? void 0 : user.user_department) === null || _d === void 0 ? void 0 : _d.department_name) !== null && _e !== void 0 ? _e : null,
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
                        commentsCount: (_f = commentMap.get(agentId)) !== null && _f !== void 0 ? _f : 0,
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
            }
            catch (err) {
                console.error("agentsPerformance error", err);
                res
                    .status(500)
                    .json({ success: false, error: (_b = err.message) !== null && _b !== void 0 ? _b : "Internal error" });
            }
        });
    },
};
