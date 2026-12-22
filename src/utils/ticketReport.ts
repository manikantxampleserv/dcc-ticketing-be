const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

interface ReportTicketInput {
  id: number;
  ticket_number: string;
  subject: string;
  status: string;
  sla_status?: string | null;
  source?: string | null;
  created_at?: Date | string | null;
  updated_at?: Date | string | null;
  resolved_at?: Date | string | null;
  closed_at?: Date | string | null;
  time_spent_minutes?: number | null;
  customer_satisfaction_rating?: number | null;
  customer_name?: string | null;
  customer_email?: string | null;
  sla_priority?: { id: number; priority: string } | null;
  categories?: { id: number; category_name: string } | null;
  customers?: { id: number; first_name: string; last_name?: string | null; email?: string | null } | null;
  agents_user?: { id: number; first_name: string; last_name?: string | null; email?: string | null } | null;
}

const normalizeBucket = (status: string) => {
  const s = (status || "").toLowerCase();
  if (s === "open" || s === "new") return "open";
  if (s === "in progress") return "in_progress";
  if (s === "resolved") return "resolved";
  if (s === "closed") return "closed";
  return "other";
};

const addCounts = (
  target: {
    total: number;
    open: number;
    in_progress: number;
    resolved: number;
    closed: number;
    other: number;
    sla_breached: number;
    time_spent_minutes: number;
  },
  ticket: ReportTicketInput
) => {
  target.total += 1;
  const bucket = normalizeBucket(ticket.status);
  target[bucket] += 1;
  if ((ticket.sla_status || "").toLowerCase() === "breached") {
    target.sla_breached += 1;
  }
  target.time_spent_minutes += Number(ticket.time_spent_minutes || 0);
};

export function buildTicketReportAnalytics(
  tickets: ReportTicketInput[],
  yearQuery?: unknown
) {
  const currentYear = new Date().getFullYear();

  const yearsSet = new Set<number>([currentYear]);
  tickets.forEach((t) => {
    if (t.created_at) {
      const y = new Date(t.created_at).getFullYear();
      if (Number.isFinite(y)) yearsSet.add(y);
    }
  });
  const availableYears = Array.from(yearsSet).sort((a, b) => b - a);

  const rawYear = typeof yearQuery === "string" ? yearQuery.trim().toLowerCase() : "";
  const isAllYears = rawYear === "all";
  const parsedYear = rawYear && !isAllYears ? parseInt(rawYear, 10) : NaN;
  const selectedYear: number | "all" = isAllYears
    ? "all"
    : Number.isFinite(parsedYear)
      ? parsedYear
      : currentYear;

  const monthlyYear = typeof selectedYear === "number" ? selectedYear : currentYear;

  const yearlyMap = new Map<
    number,
    {
      year: number;
      total: number;
      open: number;
      in_progress: number;
      resolved: number;
      closed: number;
      other: number;
      sla_breached: number;
      time_spent_minutes: number;
    }
  >();

  availableYears.forEach((y) => {
    yearlyMap.set(y, {
      year: y,
      total: 0,
      open: 0,
      in_progress: 0,
      resolved: 0,
      closed: 0,
      other: 0,
      sla_breached: 0,
      time_spent_minutes: 0,
    });
  });

  const monthlyReport = MONTH_NAMES.map((month, idx) => ({
    month_index: idx + 1,
    month,
    year: monthlyYear,
    total: 0,
    open: 0,
    in_progress: 0,
    resolved: 0,
    closed: 0,
    other: 0,
    sla_breached: 0,
    time_spent_minutes: 0,
  }));

  let thisYearTickets = 0;

  tickets.forEach((t) => {
    if (!t.created_at) return;
    const d = new Date(t.created_at);
    const y = d.getFullYear();
    const m = d.getMonth();

    if (y === currentYear) thisYearTickets += 1;

    const yearRow = yearlyMap.get(y);
    if (yearRow) addCounts(yearRow, t);

    if (y === monthlyYear && m >= 0 && m < 12) {
      addCounts(monthlyReport[m], t);
    }
  });

  const scopedTickets =
    selectedYear === "all"
      ? tickets
      : tickets.filter(
          (t) => t.created_at && new Date(t.created_at).getFullYear() === selectedYear
        );

  let openCount = 0;
  let inProgressCount = 0;
  let resolvedCount = 0;
  let closedCount = 0;
  let otherStatusCount = 0;
  let slaWithinCount = 0;
  let slaMetCount = 0;
  let slaBreachedCount = 0;
  let slaPausedCount = 0;
  let totalTimeSpentMinutes = 0;
  let resolutionSumHours = 0;
  let resolutionCount = 0;
  let csatSum = 0;
  let csatCount = 0;

  const statusMap = new Map<string, number>();
  const priorityMap = new Map<string, number>();
  const categoryMap = new Map<string, number>();
  const sourceMap = new Map<string, number>();

  scopedTickets.forEach((t) => {
    const statusLabel = t.status || "Unknown";
    statusMap.set(statusLabel, (statusMap.get(statusLabel) || 0) + 1);

    const bucket = normalizeBucket(statusLabel);
    if (bucket === "open") openCount += 1;
    else if (bucket === "in_progress") inProgressCount += 1;
    else if (bucket === "resolved") resolvedCount += 1;
    else if (bucket === "closed") closedCount += 1;
    else otherStatusCount += 1;

    const sla = (t.sla_status || "").toLowerCase();
    if (sla === "breached") slaBreachedCount += 1;
    else if (sla === "met") slaMetCount += 1;
    else if (sla === "paused") slaPausedCount += 1;
    else slaWithinCount += 1;

    totalTimeSpentMinutes += Number(t.time_spent_minutes || 0);

    const endTs = t.resolved_at || t.closed_at;
    if (t.created_at && endTs) {
      const diffHours =
        (new Date(endTs).getTime() - new Date(t.created_at).getTime()) /
        (1000 * 60 * 60);
      if (Number.isFinite(diffHours) && diffHours >= 0) {
        resolutionSumHours += diffHours;
        resolutionCount += 1;
      }
    }

    if (
      typeof t.customer_satisfaction_rating === "number" &&
      t.customer_satisfaction_rating > 0
    ) {
      csatSum += t.customer_satisfaction_rating;
      csatCount += 1;
    }

    const priorityLabel = t.sla_priority?.priority || "Unspecified";
    priorityMap.set(priorityLabel, (priorityMap.get(priorityLabel) || 0) + 1);

    const categoryLabel = t.categories?.category_name || "Uncategorized";
    categoryMap.set(categoryLabel, (categoryMap.get(categoryLabel) || 0) + 1);

    const sourceLabel = t.source || "Other";
    sourceMap.set(sourceLabel, (sourceMap.get(sourceLabel) || 0) + 1);
  });

  const toBreakdownArray = (map: Map<string, number>) =>
    Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

  const selectedCount = scopedTickets.length;
  const slaCompliancePercent =
    selectedCount > 0
      ? Number(
          (((selectedCount - slaBreachedCount) / selectedCount) * 100).toFixed(1)
        )
      : 100;

  return {
    selected_year: selectedYear,
    current_year: currentYear,
    monthly_year: monthlyYear,
    available_years: availableYears,
    summary: {
      total_tickets: tickets.length,
      this_year_tickets: thisYearTickets,
      selected_year_tickets: selectedCount,
      open_count: openCount,
      in_progress_count: inProgressCount,
      resolved_count: resolvedCount,
      closed_count: closedCount,
      other_status_count: otherStatusCount,
      sla_within_count: slaWithinCount,
      sla_met_count: slaMetCount,
      sla_breached_count: slaBreachedCount,
      sla_paused_count: slaPausedCount,
      sla_compliance_percent: slaCompliancePercent,
      avg_resolution_hours:
        resolutionCount > 0
          ? Number((resolutionSumHours / resolutionCount).toFixed(1))
          : 0,
      total_time_spent_minutes: totalTimeSpentMinutes,
      avg_csat_rating:
        csatCount > 0 ? Number((csatSum / csatCount).toFixed(2)) : null,
    },
    yearly_report: Array.from(yearlyMap.values()).sort((a, b) => b.year - a.year),
    monthly_report: monthlyReport,
    status_breakdown: toBreakdownArray(statusMap),
    priority_breakdown: toBreakdownArray(priorityMap),
    category_breakdown: toBreakdownArray(categoryMap),
    source_breakdown: toBreakdownArray(sourceMap),
    tickets: scopedTickets,
  };
}
