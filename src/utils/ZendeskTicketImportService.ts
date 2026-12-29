import axios from "axios";
import pLimit from "p-limit";
import prisma from "./prisma.config";
import { buildBackblazeFilePath, uploadFile } from "./blackbaze";
import { generateZendeskTicketNumber } from "./GenerateTicket";
import { BusinessHoursSLACalculator } from "./BussinessHoursSLACalculation";
import { getMailer } from "../types/sendCreatedResponse";
import {
  filterAllowedEmails,
  getAllowedEmailSet,
  isEmailAllowed,
  normalizeUniqueEmails,
} from "./emailWhitelist";
import {
  formatCompanyFooterHtml,
  getCompanyFooter,
} from "./userSignature";
import {
  escapeEmailHtml,
  formatEmailDate,
  formatEmailFragmentHtml,
  getInitials,
  getStatusBadgeStyle,
  parseAttachmentUrlList,
  renderAvatarCircle,
  renderEmailDocument,
  renderPillBadge,
  renderThreadAttachmentLinks,
} from "./emailTemplate";

const ZENDESK_DOMAIN = (
  process.env.ZENDESK_DOMAIN || "https://dcctz.zendesk.com"
).replace(/\/+$/, "");

const ZENDESK_CLIENT_ID = process.env.ZENDESK_CLIENT_ID || "";
const ZENDESK_CLIENT_SECRET = process.env.ZENDESK_CLIENT_SECRET || "";

const ZENDESK_HOST = (() => {
  try {
    return new URL(ZENDESK_DOMAIN).hostname.toLowerCase();
  } catch {
    return "dcctz.zendesk.com";
  }
})();

const MAX_ATTACHMENT_BYTES =
  parseInt(process.env.MAX_ATTACHMENT_SIZE || "10485760", 10) ||
  10 * 1024 * 1024;

const INITIAL_IMPORT_SETTING_KEY = "zendesk_initial_import_info";
const EMAIL_JOB_SETTING_KEY = "zendesk_continuation_email_job";

const VALID_ZENDESK_STATUSES = [
  "new",
  "open",
  "pending",
  "hold",
  "solved",
  "closed",
] as const;

const ACTIVE_TICKET_STATUSES = [
  "New",
  "Open",
  "In Progress",
  "Waiting for Customer Response",
  "Waiting for Technical Team Response",
];

const ACTIVE_STATUS_SET = new Set(ACTIVE_TICKET_STATUSES);

const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.co.in",
  "yahoo.co.uk",
  "ymail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "mail.com",
  "gmx.com",
  "gmx.net",
  "zoho.com",
  "yandex.com",
  "yandex.ru",
]);

const SYSTEM_EMAIL_RE =
  /^(mailer-daemon|postmaster|noreply|no-reply|donotreply|do-not-reply|bounces?|notifications?|automated)@/i;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ZENDESK_TO_SLA_PRIORITY: Record<string, string> = {
  urgent: "Critical",
  high: "High",
  normal: "Medium",
  low: "Low",
};

const RETRYABLE_HTTP_STATUSES = new Set([500, 502, 503, 504]);
const RETRYABLE_NET_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "ECONNABORTED",
  "EAI_AGAIN",
]);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const truncate = (value: string | null | undefined, max: number): string => {
  if (!value) return "";
  return value.length > max ? value.slice(0, max) : value;
};

const stripHtmlToPlain = (raw?: string | null): string => {
  if (!raw) return "";
  return String(raw)
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();
};

const buildSortPreview = (
  raw: string | null | undefined,
  maxWords = 30,
  maxChars = 950,
): string | null => {
  const plain = stripHtmlToPlain(raw);
  if (!plain) return null;
  const words = plain.split(/\s+/);
  const shortened =
    words.length > maxWords ? `${words.slice(0, maxWords).join(" ")}...` : plain;
  return truncate(shortened, maxChars);
};

const sanitizeFileName = (name?: string | null): string => {
  const base = (name || "attachment")
    .replace(/[/\\]/g, "_")
    .replace(/[\r\n\t\0"]/g, "_")
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/_{2,}/g, "_")
    .trim();
  return truncate(base || "attachment", 120);
};

const formatChannelSource = (channel?: string | null): string => {
  const normalized = (channel || "email").trim().toLowerCase();
  if (!normalized) return "Email";
  if (normalized === "api") return "API";
  if (normalized === "sms") return "SMS";
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
};

const mapZendeskStatus = (status?: string): string => {
  switch ((status || "").toLowerCase()) {
    case "pending":
      return "Waiting for Customer Response";
    case "hold":
      return "In Progress";
    case "solved":
      return "Resolved";
    case "closed":
      return "Closed";
    case "new":
      return "New";
    case "open":
    default:
      return "Open";
  }
};

const isZendeskEmail = (email: string): boolean => {
  const lower = email.toLowerCase();
  if (lower.endsWith(`@${ZENDESK_HOST}`)) return true;
  if (/@[^@]+\.zendesk\.com$/i.test(lower)) return true;
  return false;
};

const isRfcMessageId = (value?: string | null): value is string => {
  if (!value) return false;
  const trimmed = value.trim();
  return /^<[^<>\s]+@[^<>\s]+>$/.test(trimmed);
};

const getHandoffMessageIdPrefix = (ticketId: number): string =>
  `<ticket-${ticketId}-zendesk-handoff-`;

const isCorporateDomain = (domain?: string | null): boolean => {
  if (!domain) return false;
  return !FREE_EMAIL_DOMAINS.has(domain.toLowerCase());
};

// OAuth token cache in memory
let cachedAccessToken: string | null = null;
let tokenExpiresAt = 0;

const getZendeskAccessToken = async (forceRefresh = false): Promise<string> => {
  const now = Date.now();

  if (!forceRefresh && cachedAccessToken && now < tokenExpiresAt - 60_000) {
    return cachedAccessToken;
  }

  if (!ZENDESK_CLIENT_ID || !ZENDESK_CLIENT_SECRET) {
    throw new Error(
      "Missing ZENDESK_CLIENT_ID or ZENDESK_CLIENT_SECRET in environment variables.",
    );
  }

  const response = await axios.post(
    `${ZENDESK_DOMAIN}/oauth/tokens`,
    {
      grant_type: "client_credentials",
      client_id: ZENDESK_CLIENT_ID,
      client_secret: ZENDESK_CLIENT_SECRET,
      scope: "read",
    },
    {
      headers: { "Content-Type": "application/json" },
      timeout: 30_000,
    },
  );

  cachedAccessToken = response.data.access_token;
  const expiresInMs = (response.data.expires_in || 3600) * 1000;
  tokenExpiresAt = now + expiresInMs;

  return cachedAccessToken!;
};

let lastRequestTime = 0;

const throttleZendesk = async (): Promise<void> => {
  const now = Date.now();
  const diff = now - lastRequestTime;
  if (diff < 200) {
    await sleep(200 - diff);
  }
  lastRequestTime = Date.now();
};

const safeAxios = async (url: string, options: any = {}, retries = 5) => {
  let tokenRefreshed = false;
  let attempt = 0;

  while (attempt < retries) {
    attempt++;
    try {
      await throttleZendesk();
      const token = await getZendeskAccessToken();

      return await axios.get(url, {
        timeout: 30_000,
        ...options,
        headers: {
          ...options.headers,
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      });
    } catch (err: any) {
      const status = err.response?.status;
      if (status === 429 && attempt < retries) {
        const retryAfter = Number(err.response?.headers?.["retry-after"]);
        const waitMs =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 60_000)
            : 10_000;
        console.log(`429 -> waiting ${waitMs / 1000}s before retrying Zendesk API`);
        await sleep(waitMs);
        continue;
      }

      if (status === 401 && !tokenRefreshed) {
        console.log("401 -> refreshing Zendesk OAuth token...");
        await getZendeskAccessToken(true);
        tokenRefreshed = true;
        attempt--; // Don't burn a retry on a one-time token refresh
        continue;
      }

      if (
        attempt < retries &&
        (RETRYABLE_HTTP_STATUSES.has(status) ||
          RETRYABLE_NET_CODES.has(err.code))
      ) {
        const waitMs = Math.min(1000 * Math.pow(2, attempt - 1), 10_000);
        console.warn(
          `Zendesk transient error (${status || err.code}) -> retrying in ${waitMs / 1000}s`,
        );
        await sleep(waitMs);
        continue;
      }

      throw err;
    }
  }

  throw new Error("Max retries exceeded while calling Zendesk API");
};

const isZendeskUrl = (rawUrl: string): boolean => {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === ZENDESK_HOST || host.endsWith(".zendesk.com");
  } catch {
    return false;
  }
};

/**
 * Downloads a Zendesk attachment safely, following cross-origin redirects (e.g. to S3/CloudFront)
 * WITHOUT forwarding the Zendesk OAuth Bearer token to third-party storage hosts.
 */
const downloadZendeskAttachment = async (
  contentUrl: string,
  expectedSize?: number,
): Promise<Buffer> => {
  if (expectedSize && expectedSize > MAX_ATTACHMENT_BYTES) {
    throw new Error(`Attachment exceeds max size (${expectedSize} bytes)`);
  }

  let currentUrl = contentUrl;
  let tokenRefreshed = false;

  for (let redirects = 0; redirects < 6; redirects++) {
    const attachAuth = isZendeskUrl(currentUrl);
    if (attachAuth) await throttleZendesk();
    const headers: Record<string, string> = {};
    if (attachAuth) {
      headers.Authorization = `Bearer ${await getZendeskAccessToken()}`;
    }

    const res = await axios.get(currentUrl, {
      responseType: "arraybuffer",
      timeout: 30_000,
      maxRedirects: 0,
      headers,
      validateStatus: (status) => status >= 200 && status < 400,
    });

    if (res.status >= 300 && res.status < 400 && res.headers?.location) {
      currentUrl = new URL(res.headers.location, currentUrl).toString();
      continue;
    }

    if (res.status === 401 && attachAuth && !tokenRefreshed) {
      await getZendeskAccessToken(true);
      tokenRefreshed = true;
      redirects--;
      continue;
    }

    const buffer = Buffer.from(res.data);
    if (buffer.length > MAX_ATTACHMENT_BYTES) {
      throw new Error(`Attachment exceeds max size (${buffer.length} bytes)`);
    }
    return buffer;
  }

  throw new Error("Too many redirects while downloading Zendesk attachment");
};

export interface ZendeskImportSummary {
  status: "idle" | "running" | "completed" | "failed";
  startedAt?: string;
  finishedAt?: string;
  imported: number;
  updatedExisting: number;
  skipped: number;
  failed: number;
  totalScanned: number;
  totalExpected: number | null;
  commentsImported: number;
  attachmentsUploaded: number;
  attachmentsFailed: number;
  emailsSent: number;
  emailsSkipped: number;
  emailsFailed: number;
  createdFrom?: string | null;
  excludedStatuses: string[];
  syncExistingNumbers: boolean;
  sendCustomerEmail: boolean;
  emailIncludeHistory: "latest" | "full";
  error?: string;
}

export interface ZendeskEmailJobSummary {
  status: "idle" | "running" | "completed" | "failed";
  startedAt?: string;
  finishedAt?: string;
  totalEligible: number;
  sent: number;
  skipped: number;
  failed: number;
  includeHistory: "latest" | "full";
  error?: string;
}

export interface ZendeskContinuationSummary {
  totalZendeskTickets: number;
  legacyNumberCount: number;
  activeZendeskTickets: number;
  alreadyNotifiedCount: number;
  eligibleCount: number;
  skippedNoOrInvalidEmailCount: number;
  skippedBlockedByWhitelistCount: number;
  customerEmailsDisabled: boolean;
  whitelistActive: boolean;
  whitelistCount: number;
  supportEmail: string;
  sampleEligible: Array<{
    id: number;
    ticket_number: string;
    zendesk_ticket_id: number;
    subject: string;
    customer_email: string;
    status: string;
  }>;
}

export interface ZendeskImportOptions {
  createdFrom?: string | null;
  excludedStatuses?: string[];
  excludeSolved?: boolean;
  syncExistingNumbers?: boolean;
  sendCustomerEmail?: boolean;
  emailIncludeHistory?: "latest" | "full";
  customEmailMessage?: string | null;
}

export interface ZendeskContinuationEmailOptions {
  includeHistory?: "latest" | "full";
  customMessage?: string | null;
  ticketIds?: number[];
}

export interface ZendeskBackfillResult {
  totalZendeskTickets: number;
  alreadyPrefixed: number;
  updated: number;
  conflicts: Array<{
    ticketId: number;
    zendeskTicketId: number;
    currentNumber: string;
    targetNumber: string;
    reason: string;
  }>;
}

type UserMapEntry = { email?: string; name?: string } | null;

export class ZendeskTicketImportService {
  private static isImporting = false;
  private static isSendingEmails = false;

  private static lastImportSummary: ZendeskImportSummary = {
    status: "idle",
    imported: 0,
    updatedExisting: 0,
    skipped: 0,
    failed: 0,
    totalScanned: 0,
    totalExpected: null,
    commentsImported: 0,
    attachmentsUploaded: 0,
    attachmentsFailed: 0,
    emailsSent: 0,
    emailsSkipped: 0,
    emailsFailed: 0,
    createdFrom: null,
    excludedStatuses: ["closed"],
    syncExistingNumbers: true,
    sendCustomerEmail: false,
    emailIncludeHistory: "latest",
  };

  private static lastEmailJob: ZendeskEmailJobSummary = {
    status: "idle",
    totalEligible: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
    includeHistory: "latest",
  };

  private static async persistJsonSetting(
    key: string,
    payload: unknown,
    description: string,
  ): Promise<void> {
    try {
      await prisma.system_settings.upsert({
        where: { setting_key: key },
        create: {
          setting_key: key,
          setting_value: JSON.stringify(payload),
          description,
          data_type: "JSON",
        },
        update: {
          setting_value: JSON.stringify(payload),
          updated_at: new Date(),
        },
      });
    } catch (err) {
      console.warn(`⚠️ Failed to persist ${key}:`, err);
    }
  }

  private static async persistImportSummary(
    summary: ZendeskImportSummary,
  ): Promise<void> {
    await this.persistJsonSetting(
      INITIAL_IMPORT_SETTING_KEY,
      summary,
      "Last Zendesk initial ticket import summary",
    );
  }

  private static async persistEmailJob(
    job: ZendeskEmailJobSummary,
  ): Promise<void> {
    await this.persistJsonSetting(
      EMAIL_JOB_SETTING_KEY,
      job,
      "Last Zendesk continuation email job summary",
    );
  }

  static async getImportStatus(): Promise<
    ZendeskImportSummary & {
      isImporting: boolean;
      isSendingEmails: boolean;
      emailJob: ZendeskEmailJobSummary;
    }
  > {
    if (!this.isImporting && this.lastImportSummary.status === "idle") {
      try {
        const saved = await prisma.system_settings.findUnique({
          where: { setting_key: INITIAL_IMPORT_SETTING_KEY },
        });
        if (saved?.setting_value) {
          const parsed = JSON.parse(saved.setting_value);
          if (parsed && typeof parsed === "object") {
            this.lastImportSummary = {
              ...this.lastImportSummary,
              ...parsed,
            };
          }
        }
      } catch {
        // Ignore parse errors
      }
    }

    if (!this.isSendingEmails && this.lastEmailJob.status === "idle") {
      try {
        const saved = await prisma.system_settings.findUnique({
          where: { setting_key: EMAIL_JOB_SETTING_KEY },
        });
        if (saved?.setting_value) {
          const parsed = JSON.parse(saved.setting_value);
          if (parsed && typeof parsed === "object") {
            this.lastEmailJob = {
              ...this.lastEmailJob,
              ...parsed,
            };
          }
        }
      } catch {
        // Ignore parse errors
      }
    }

    return {
      ...this.lastImportSummary,
      isImporting: this.isImporting,
      isSendingEmails: this.isSendingEmails,
      emailJob: { ...this.lastEmailJob },
    };
  }

  private static async getSupportEmailAddresses(): Promise<{
    fromEmail: string;
    internalInboxSet: Set<string>;
  }> {
    const internalInboxSet = new Set<string>();
    const envFromEmail = (process.env.SMTP_FROM_EMAIL || "").trim().toLowerCase();
    const envReplyTo = (process.env.SMTP_REPLY_TO || "").trim().toLowerCase();
    const envUsername = (process.env.SMTP_USERNAME || "").trim().toLowerCase();
    let fromEmail = envFromEmail || envUsername;

    try {
      const dbConfig = await prisma.email_configurations.findFirst({
        where: { log_inst: 1, is_active: { not: false } },
        select: { from_email: true, username: true },
      });
      if (dbConfig?.from_email) {
        const dbFrom = dbConfig.from_email.trim().toLowerCase();
        internalInboxSet.add(dbFrom);
        if (!envFromEmail) {
          fromEmail = dbFrom;
        }
      }
      if (dbConfig?.username) {
        internalInboxSet.add(dbConfig.username.trim().toLowerCase());
      }
    } catch {
      // Fallback to env values
    }

    if (fromEmail) internalInboxSet.add(fromEmail);
    if (envFromEmail) internalInboxSet.add(envFromEmail);
    if (envReplyTo) internalInboxSet.add(envReplyTo);
    if (envUsername) internalInboxSet.add(envUsername);
    return { fromEmail, internalInboxSet };
  }

  private static async resolveZendeskUser(
    zendeskUserId: number | null | undefined,
    userMap: Record<number, UserMapEntry>,
  ): Promise<UserMapEntry> {
    if (!zendeskUserId) return null;
    if (Object.prototype.hasOwnProperty.call(userMap, zendeskUserId)) {
      return userMap[zendeskUserId];
    }

    try {
      const res = await safeAxios(
        `${ZENDESK_DOMAIN}/api/v2/users/${zendeskUserId}.json`,
      );
      const u = res.data?.user;
      if (u) {
        userMap[zendeskUserId] = {
          email: u.email ? String(u.email).trim().toLowerCase() : undefined,
          name: u.name ? String(u.name).trim() : undefined,
        };
        return userMap[zendeskUserId];
      }
    } catch {
      // Cache negative lookup so deleted/unresolvable users aren't hammered repeatedly
    }
    userMap[zendeskUserId] = null;
    return null;
  }

  private static isEligibleCustomerRecipient(
    email: string | null | undefined,
    internalInboxSet: Set<string>,
    agentEmailSet: Set<string>,
  ): boolean {
    if (!email) return false;
    const normalized = email.trim().toLowerCase();
    if (!EMAIL_RE.test(normalized)) return false;
    if (SYSTEM_EMAIL_RE.test(normalized)) return false;
    if (isZendeskEmail(normalized)) return false;
    if (internalInboxSet.has(normalized)) return false;
    if (agentEmailSet.has(normalized)) return false;
    return true;
  }

  private static async hasHandoffEmailBeenSent(
    ticketId: number,
  ): Promise<boolean> {
    const existing = await prisma.ticket_comments.findFirst({
      where: {
        ticket_id: ticketId,
        email_message_id: {
          startsWith: getHandoffMessageIdPrefix(ticketId),
        },
      },
      select: { id: true },
    });
    return Boolean(existing);
  }

  /**
   * Computes accurate initial SLA history rows for an imported Zendesk ticket WITHOUT
   * leaving past-due rows as "Pending" (which would trigger an alert email storm from SLA cron).
   */
  private static async createImportedTicketSLAHistory(params: {
    ticketId: number;
    slaConfig: any;
    createdAt: Date;
    updatedAt: Date;
    status: string;
    firstAgentReplyAt: Date | null;
  }): Promise<void> {
    const {
      ticketId,
      slaConfig,
      createdAt,
      updatedAt,
      status,
      firstAgentReplyAt,
    } = params;

    if (!slaConfig || status === "Resolved" || status === "Closed" || status === "Merged") {
      return;
    }

    const now = new Date();
    const businessConfig = {
      business_hours_only: slaConfig.business_hours_only ?? false,
      business_start_time: slaConfig.business_start_time || "09:00:00",
      business_end_time: slaConfig.business_end_time || "17:00:00",
      include_weekends: slaConfig.include_weekends ?? false,
    };

    const responseDeadline = BusinessHoursSLACalculator.calculateSLADeadline(
      createdAt,
      slaConfig.response_time_hours,
      businessConfig,
    );
    const resolutionDeadline = BusinessHoursSLACalculator.calculateSLADeadline(
      createdAt,
      slaConfig.resolution_time_hours,
      businessConfig,
    );

    let responseStatus = "Pending";
    let responseActual: Date | null = null;
    let responseBreachMin: number | null = null;

    if (firstAgentReplyAt) {
      responseActual = firstAgentReplyAt;
      if (firstAgentReplyAt <= responseDeadline) {
        responseStatus = "Met";
      } else {
        responseStatus = "Breached";
        responseBreachMin = Math.floor(
          (firstAgentReplyAt.getTime() - responseDeadline.getTime()) / 60000,
        );
      }
    } else if (responseDeadline <= now) {
      responseStatus = "Breached";
      responseActual = now;
      responseBreachMin = Math.floor(
        (now.getTime() - responseDeadline.getTime()) / 60000,
      );
    }

    const isWaitingCustomer = status === "Waiting for Customer Response";
    let resolutionStatus = "Pending";
    let resolutionActual: Date | null = null;
    let resolutionPausedAt: Date | null = null;
    let resolutionBreachMin: number | null = null;
    let ticketSlaStatus = "Within";

    if (isWaitingCustomer) {
      resolutionStatus = "Paused";
      resolutionPausedAt = updatedAt;
      ticketSlaStatus = "Paused";
    } else if (resolutionDeadline <= now) {
      resolutionStatus = "Breached";
      resolutionActual = now;
      resolutionBreachMin = Math.floor(
        (now.getTime() - resolutionDeadline.getTime()) / 60000,
      );
      ticketSlaStatus = "Breached";
    } else if (responseStatus === "Breached") {
      ticketSlaStatus = "Breached";
    }

    await Promise.all([
      prisma.sla_history.createMany({
        data: [
          {
            ticket_id: ticketId,
            sla_type: "Response",
            target_time: responseDeadline,
            actual_time: responseActual,
            status: responseStatus,
            time_to_breach: responseBreachMin,
          },
          {
            ticket_id: ticketId,
            sla_type: "Resolution",
            target_time: resolutionDeadline,
            actual_time: resolutionActual,
            paused_at: resolutionPausedAt,
            status: resolutionStatus,
            time_to_breach: resolutionBreachMin,
          },
        ],
      }),
      prisma.tickets.update({
        where: { id: ticketId },
        data: {
          sla_deadline: resolutionDeadline,
          sla_status: ticketSlaStatus,
          ...(isWaitingCustomer ? { sla_paused_at: updatedAt } : {}),
          updated_at: updatedAt,
        },
      }),
    ]);
  }

  private static async syncTicketCCs(params: {
    localTicketId: number;
    zendeskTicket: any;
    extraEmails: string[];
    requesterEmail: string | null;
    userMap: Record<number, UserMapEntry>;
    userEmailMap: Record<string, number>;
    internalInboxSet: Set<string>;
  }): Promise<void> {
    const {
      localTicketId,
      zendeskTicket,
      extraEmails,
      requesterEmail,
      userMap,
      userEmailMap,
      internalInboxSet,
    } = params;

    const ccIdCandidates = new Set<number>([
      ...(Array.isArray(zendeskTicket?.email_cc_ids)
        ? zendeskTicket.email_cc_ids
        : []),
      ...(Array.isArray(zendeskTicket?.collaborator_ids)
        ? zendeskTicket.collaborator_ids
        : []),
      ...(Array.isArray(zendeskTicket?.follower_ids)
        ? zendeskTicket.follower_ids
        : []),
    ]);

    const candidateEmails = new Set<string>(
      extraEmails.map((e) => e.trim().toLowerCase()).filter(Boolean),
    );

    for (const ccUserId of ccIdCandidates) {
      if (!ccUserId || ccUserId === zendeskTicket?.requester_id || ccUserId === zendeskTicket?.assignee_id) {
        continue;
      }
      const resolved = await this.resolveZendeskUser(ccUserId, userMap);
      if (resolved?.email) candidateEmails.add(resolved.email);
    }

    if (candidateEmails.size === 0) return;

    const existingRows = await prisma.cc_of_ticket.findMany({
      where: { ticket_id: localTicketId },
      select: { user_id: true, others_of_ticket_cc: true },
    });

    const existingUserIds = new Set<number>();
    const existingExternalEmails = new Set<string>();
    for (const row of existingRows) {
      if (row.user_id) existingUserIds.add(row.user_id);
      if (row.others_of_ticket_cc) {
        existingExternalEmails.add(row.others_of_ticket_cc.trim().toLowerCase());
      }
    }

    const toInsert: Array<{
      ticket_id: number;
      user_id?: number;
      others_of_ticket_cc?: string;
    }> = [];

    for (const email of candidateEmails) {
      if (!EMAIL_RE.test(email)) continue;
      if (requesterEmail && email === requesterEmail) continue;
      if (isZendeskEmail(email)) continue;
      if (internalInboxSet.has(email)) continue;
      if (SYSTEM_EMAIL_RE.test(email)) continue;

      const matchedUserId = userEmailMap[email];
      if (matchedUserId) {
        if (!existingUserIds.has(matchedUserId)) {
          existingUserIds.add(matchedUserId);
          toInsert.push({ ticket_id: localTicketId, user_id: matchedUserId });
        }
      } else if (!existingExternalEmails.has(email)) {
        existingExternalEmails.add(email);
        toInsert.push({
          ticket_id: localTicketId,
          others_of_ticket_cc: truncate(email, 255),
        });
      }
    }

    if (toInsert.length > 0) {
      await prisma.cc_of_ticket.createMany({ data: toInsert });
    }
  }

  private static async fetchAllZendeskComments(
    zendeskTicketId: number,
  ): Promise<any[]> {
    const allComments: any[] = [];
    const seenUrls = new Set<string>();
    let url: string | null =
      `${ZENDESK_DOMAIN}/api/v2/tickets/${zendeskTicketId}/comments.json?sort_order=asc&page[size]=100`;

    while (url && !seenUrls.has(url)) {
      seenUrls.add(url);
      const response = await safeAxios(url);
      const batch = Array.isArray(response.data?.comments)
        ? response.data.comments
        : [];
      allComments.push(...batch);

      url = response.data?.meta?.has_more
        ? response.data?.links?.next || null
        : response.data?.next_page || null;
    }

    allComments.sort((a, b) => {
      const tA = a?.created_at ? new Date(a.created_at).getTime() : 0;
      const tB = b?.created_at ? new Date(b.created_at).getTime() : 0;
      return tA - tB;
    });

    return allComments;
  }

  private static async uploadCommentAttachments(
    zendeskTicketId: number,
    attachments: any[],
    summaryStats: { uploaded: number; failed: number },
  ): Promise<string[]> {
    if (!Array.isArray(attachments) || attachments.length === 0) return [];

    const attachmentLimit = pLimit(2);
    const results = await Promise.all(
      attachments.map((a: any) =>
        attachmentLimit(async () => {
          try {
            if (!a?.content_url) return null;
            const buffer = await downloadZendeskAttachment(
              a.content_url,
              Number(a.size) || undefined,
            );
            const cleanName = sanitizeFileName(a.file_name);
            const storageKey = buildBackblazeFilePath(
              "ticket-comment-attachment",
              `ZEN-${zendeskTicketId}`,
              cleanName,
            );
            const uploadedUrl = await uploadFile(
              buffer,
              storageKey,
              a.content_type || "application/octet-stream",
            );
            summaryStats.uploaded += 1;
            return uploadedUrl;
          } catch (attErr: any) {
            summaryStats.failed += 1;
            console.warn(
              `⚠️ Failed to upload attachment "${a?.file_name}" on Zendesk #${zendeskTicketId}: ${attErr?.message || attErr}`,
            );
            return null;
          }
        }),
      ),
    );

    return results.filter((u): u is string => Boolean(u));
  }

  /**
   * Imports all paginated comments for a Zendesk ticket, folds the initial public comment
   * into the ticket's description/attachments/original_email_message_id, syncs deduplicated CCs,
   * and returns metadata needed to keep ticket fields accurate.
   */
  static async importComments(
    zendeskTicket: any,
    localTicketId: number,
    userMap: Record<number, UserMapEntry>,
    customerEmailMap: Record<string, number>,
    customerDomainMap: Record<string, number>,
    userEmailMap: Record<string, number>,
    internalInboxSet: Set<string>,
    requesterEmail: string | null,
  ): Promise<{
    commentsImported: number;
    attachmentsUploaded: number;
    attachmentsFailed: number;
    firstAgentReplyAt: Date | null;
    originalMessageId: string | null;
    latestThreadMessageId: string | null;
    initialDescriptionHtml: string | null;
    initialPlainText: string | null;
    initialAttachmentUrls: string[];
    sortComment: string | null;
  }> {
    const zendeskTicketId = Number(zendeskTicket.id);
    const attachmentStats = { uploaded: 0, failed: 0 };
    const result = {
      commentsImported: 0,
      attachmentsUploaded: 0,
      attachmentsFailed: 0,
      firstAgentReplyAt: null as Date | null,
      originalMessageId: null as string | null,
      latestThreadMessageId: null as string | null,
      initialDescriptionHtml: null as string | null,
      initialPlainText: null as string | null,
      initialAttachmentUrls: [] as string[],
      sortComment: null as string | null,
    };

    const comments = await this.fetchAllZendeskComments(zendeskTicketId);
    const collectedCcEmails: string[] = [];

    // Check existing comments for idempotency
    const existingComments = await prisma.ticket_comments.findMany({
      where: { ticket_id: localTicketId },
      select: {
        email_message_id: true,
        created_at: true,
        is_internal: true,
        comment_text: true,
      },
    });
    const existingMsgIds = new Set(
      existingComments
        .map((ec) => ec.email_message_id)
        .filter((m): m is string => Boolean(m)),
    );
    const existingSignatures = new Set(
      existingComments.map(
        (ec) =>
          `${new Date(ec.created_at).getTime()}|${ec.is_internal ? 1 : 0}|${stripHtmlToPlain(ec.comment_text).slice(0, 120)}`,
      ),
    );

    let lastPublicCommentText: string | null = null;
    let lastAnyCommentText: string | null = null;

    for (let idx = 0; idx < comments.length; idx++) {
      const c = comments[idx];
      const msgIdRaw = c?.metadata?.system?.message_id
        ? String(c.metadata.system.message_id).trim()
        : null;
      const msgId = msgIdRaw ? truncate(msgIdRaw, 255) : null;

      if (msgId) {
        if (!result.originalMessageId) result.originalMessageId = msgId;
        if (c.public !== false) result.latestThreadMessageId = msgId;
      }

      const recipients = c?.via?.source?.from?.original_recipients;
      if (Array.isArray(recipients)) {
        for (const r of recipients) {
          if (r && typeof r === "string") collectedCcEmails.push(r);
        }
      }

      const isPublic = c.public !== false;
      const commentBodyHtml = c.html_body || c.body || "";
      const commentPlain = c.plain_body || stripHtmlToPlain(commentBodyHtml);

      // Fold the initial public Zendesk comment into ticket.description/attachments
      // (matches how native inbound email tickets avoid duplicating the initial email as comment #1)
      if (idx === 0 && isPublic) {
        result.initialDescriptionHtml = commentBodyHtml || null;
        result.initialPlainText = commentPlain || null;
        if (Array.isArray(c.attachments) && c.attachments.length > 0) {
          result.initialAttachmentUrls = await this.uploadCommentAttachments(
            zendeskTicketId,
            c.attachments,
            attachmentStats,
          );
        }
        continue;
      }

      if (isPublic && (commentPlain || commentBodyHtml)) {
        lastPublicCommentText = commentPlain || commentBodyHtml;
      }
      if (commentPlain || commentBodyHtml) {
        lastAnyCommentText = commentPlain || commentBodyHtml;
      }

      const commentCreatedAt = c.created_at ? new Date(c.created_at) : new Date();
      const signature = `${commentCreatedAt.getTime()}|${isPublic ? 0 : 1}|${stripHtmlToPlain(commentBodyHtml).slice(0, 120)}`;
      if (
        (msgId && existingMsgIds.has(msgId)) ||
        existingSignatures.has(signature)
      ) {
        continue;
      }

      const zendeskAuthor = await this.resolveZendeskUser(c.author_id, userMap);
      const authorEmail = zendeskAuthor?.email?.toLowerCase() || null;

      let userId: number | null = null;
      let customerId: number | null = null;

      if (authorEmail) {
        userId = userEmailMap[authorEmail] || null;
        if (!userId) {
          customerId = customerEmailMap[authorEmail] || null;
          if (!customerId && authorEmail.includes("@")) {
            const domain = authorEmail.split("@")[1];
            if (isCorporateDomain(domain)) {
              customerId = customerDomainMap[domain] || null;
            }
          }
        }
      }

      if (
        isPublic &&
        userId &&
        authorEmail !== requesterEmail &&
        (!result.firstAgentReplyAt || commentCreatedAt < result.firstAgentReplyAt)
      ) {
        result.firstAgentReplyAt = commentCreatedAt;
      }

      const attachmentUrls = await this.uploadCommentAttachments(
        zendeskTicketId,
        c.attachments || [],
        attachmentStats,
      );

      // Classify comment_type so TicketDetail renders non-agent public replies as Customer (not "System")
      const commentType = !isPublic
        ? "internal"
        : userId
          ? "public"
          : "Email";

      await prisma.ticket_comments.create({
        data: {
          ticket_id: localTicketId,
          comment_text: commentBodyHtml || "",
          email_body_text: commentPlain || null,
          comment_type: commentType,
          is_internal: !isPublic,
          email_message_id: msgId,
          created_at: commentCreatedAt,
          user_id: userId,
          customer_id: customerId,
          attachment_urls: attachmentUrls.length
            ? JSON.stringify(attachmentUrls)
            : null,
        },
      });

      if (msgId) existingMsgIds.add(msgId);
      existingSignatures.add(signature);
      result.commentsImported += 1;
    }

    await this.syncTicketCCs({
      localTicketId,
      zendeskTicket,
      extraEmails: collectedCcEmails,
      requesterEmail,
      userMap,
      userEmailMap,
      internalInboxSet,
    }).catch((ccErr) => {
      console.warn(
        `⚠️ CC sync failed for Zendesk #${zendeskTicketId}: ${ccErr?.message || ccErr}`,
      );
    });

    result.attachmentsUploaded = attachmentStats.uploaded;
    result.attachmentsFailed = attachmentStats.failed;
    result.sortComment = buildSortPreview(
      lastPublicCommentText || lastAnyCommentText,
    );

    return result;
  }

  /**
   * Sends ONE consolidated continuation email for an active imported Zendesk ticket
   * so the customer can reply directly to keep the conversation going under #ZEN-<id>.
   * Strictly idempotent and excludes all internal notes.
   */
  static async sendContinuationEmailForTicket(
    ticketId: number,
    options?: {
      includeHistory?: "latest" | "full";
      customMessage?: string | null;
      internalInboxSet?: Set<string>;
      agentEmailSet?: Set<string>;
    },
  ): Promise<{
    sent: boolean;
    reason?: string;
    messageId?: string;
  }> {
    if (process.env.DISABLE_CUSTOMER_EMAILS === "true") {
      return { sent: false, reason: "DISABLE_CUSTOMER_EMAILS is enabled" };
    }

    const ticket = await prisma.tickets.findUnique({
      where: { id: ticketId },
      include: {
        customers: {
          include: { companies: true },
        },
        agents_user: {
          select: { id: true, first_name: true, last_name: true, email: true },
        },
        cc_of_ticket: {
          include: {
            user_of_ticket_cc: { select: { email: true } },
          },
        },
        ticket_comments: {
          where: {
            is_internal: false,
            comment_type: { not: "System" },
          },
          include: {
            ticket_comment_users: {
              select: { first_name: true, last_name: true, email: true },
            },
            ticket_comment_customers: {
              select: { first_name: true, last_name: true, email: true },
            },
          },
          orderBy: { created_at: "desc" },
          take: options?.includeHistory === "full" ? 10 : 5,
        },
      },
    });

    if (!ticket) {
      return { sent: false, reason: "Ticket not found" };
    }

    if (!ticket.zendesk_ticket_id) {
      return { sent: false, reason: "Not a Zendesk-imported ticket" };
    }

    if (!ACTIVE_STATUS_SET.has(ticket.status)) {
      return {
        sent: false,
        reason: `Skipped non-active status (${ticket.status})`,
      };
    }

    if (await this.hasHandoffEmailBeenSent(ticket.id)) {
      return { sent: false, reason: "Continuation email already sent" };
    }

    const internalInboxSet =
      options?.internalInboxSet ||
      (await this.getSupportEmailAddresses()).internalInboxSet;

    let agentEmailSet = options?.agentEmailSet;
    if (!agentEmailSet) {
      const users = await prisma.users.findMany({ select: { email: true } });
      agentEmailSet = new Set(
        users.map((u) => u.email.trim().toLowerCase()).filter(Boolean),
      );
    }

    const candidateEmails = normalizeUniqueEmails([
      ticket.customer_email,
      ticket.customers?.email,
    ]);
    const validRecipients = candidateEmails.filter((email) =>
      this.isEligibleCustomerRecipient(email, internalInboxSet, agentEmailSet!),
    );

    if (validRecipients.length === 0) {
      return { sent: false, reason: "No eligible customer email address" };
    }

    const recipientEmail = validRecipients[0];
    if (!isEmailAllowed(recipientEmail)) {
      return {
        sent: false,
        reason: `Recipient ${recipientEmail} blocked by ALLOWED_TICKET_EMAILS`,
      };
    }

    const externalCcs = filterAllowedEmails(
      (ticket.cc_of_ticket || [])
        .map((cc) => cc.others_of_ticket_cc)
        .filter((e): e is string => Boolean(e)),
    ).filter(
      (email) =>
        email !== recipientEmail &&
        this.isEligibleCustomerRecipient(email, internalInboxSet, agentEmailSet!),
    );

    const [{ transporter, fromEmail, fromName, replyTo }, companyFooter] =
      await Promise.all([
        getMailer(),
        getCompanyFooter({
          companyId: ticket.customers?.company_id || null,
          requesterEmail: recipientEmail,
        }),
      ]);

    const domain = fromEmail.includes("@")
      ? fromEmail.split("@")[1]
      : "dcctz.com";
    const safeFromName = (fromName || "Doubleclick Consulting Limited").replace(
      /[\r\n"]+/g,
      "",
    );

    const includeHistory = options?.includeHistory || "latest";
    const publicComments = ticket.ticket_comments || [];
    const commentsToShow =
      includeHistory === "full" ? publicComments : publicComments.slice(0, 1);

    const requesterDisplay =
      ticket.customer_name ||
      (ticket.customers
        ? `${ticket.customers.first_name || ""} ${ticket.customers.last_name || ""}`.trim()
        : "") ||
      recipientEmail;

    const cleanSub = (ticket.subject || "Support Ticket")
      .replace(/^(Re:|RE:)\s*/i, "")
      .trim();
    const subject = cleanSub.includes(`[#${ticket.ticket_number}]`)
      ? `Re: ${cleanSub}`
      : `Re: ${cleanSub} [#${ticket.ticket_number}]`;

    const handoffMessageId = `${getHandoffMessageIdPrefix(ticket.id)}${Date.now()}@${domain}>`;

    const referenceIds = Array.from(
      new Set(
        [
          ticket.original_email_message_id,
          ...[...publicComments]
            .reverse()
            .map((c) => c.email_message_id)
            .filter((m): m is string => Boolean(m)),
          ticket.email_thread_id,
        ].filter(isRfcMessageId),
      ),
    );

    const headers: Record<string, string> = {
      "Auto-Submitted": "auto-generated",
      "X-DCC-System-Email": "true",
      "X-Ticket-ID": ticket.ticket_number,
      "X-Ticket-DB-ID": String(ticket.id),
      "X-Zendesk-Ticket-ID": String(ticket.zendesk_ticket_id),
      "Thread-Topic": cleanSub,
    };

    if (referenceIds.length > 0) {
      headers["In-Reply-To"] = referenceIds[referenceIds.length - 1];
      headers["References"] = referenceIds.join(" ");
    }

    const defaultIntro = `We have migrated your open support request from Zendesk (#${ticket.zendesk_ticket_id}) to our updated support platform. Your new ticket reference is #${ticket.ticket_number}.`;
    const introText = options?.customMessage?.trim() || defaultIntro;
    const introHtml = formatEmailFragmentHtml(introText);

    const threadCards: string[] = [];

    for (const c of commentsToShow) {
      const isAgent = Boolean(c.ticket_comment_users);
      const authorName = c.ticket_comment_users
        ? `${c.ticket_comment_users.first_name || ""} ${c.ticket_comment_users.last_name || ""}`.trim()
        : c.ticket_comment_customers
          ? `${c.ticket_comment_customers.first_name || ""} ${c.ticket_comment_customers.last_name || ""}`.trim()
          : requesterDisplay;
      const authorLabel = authorName || (isAgent ? "Support Team" : requesterDisplay);
      const borderColor = isAgent ? "#2563eb" : "#16a34a";
      const badge = isAgent
        ? renderPillBadge({
            label: "Support",
            bg: "#eff6ff",
            color: "#1d4ed8",
            border: "#bfdbfe",
          })
        : renderPillBadge({
            label: "Customer",
            bg: "#f0fdf4",
            color: "#15803d",
            border: "#bbf7d0",
          });
      const dateStr = formatEmailDate(c.created_at);
      const bodyHtml = formatEmailFragmentHtml(c.comment_text);
      const attHtml = renderThreadAttachmentLinks(
        parseAttachmentUrlList(c.attachment_urls),
      );

      if (!bodyHtml && !attHtml) continue;

      threadCards.push(`
        <tr>
          <td>
            <div style="background-color:#ffffff; border:1px solid #e2e8f0; border-left:3px solid ${borderColor}; border-radius:8px; overflow:hidden;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                <tr>
                  <td class="dcc-thread-card" style="padding:14px 18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                      <tr>
                        <td width="28" valign="middle" style="width:28px; vertical-align:middle;">
                          ${renderAvatarCircle(getInitials(authorLabel), borderColor, 28)}
                        </td>
                        <td valign="middle" style="padding-left:10px; vertical-align:middle;">
                          <div style="font-size:13px; font-weight:600; color:#0f172a; line-height:1.3;">
                            ${escapeEmailHtml(authorLabel)}${badge}
                          </div>
                          ${
                            dateStr
                              ? `<div style="font-size:11px; color:#64748b; line-height:1.3; margin-top:1px;">${escapeEmailHtml(dateStr)}</div>`
                              : ""
                          }
                        </td>
                      </tr>
                    </table>
                    ${
                      bodyHtml
                        ? `<div class="dcc-prose" style="padding-top:10px; font-size:13px; color:#334155; line-height:1.55; word-break:break-word;">${bodyHtml}</div>`
                        : ""
                    }
                    ${attHtml}
                  </td>
                </tr>
              </table>
            </div>
          </td>
        </tr>`);
    }

    const originalDescriptionHtml = formatEmailFragmentHtml(ticket.description);
    if (originalDescriptionHtml) {
      const origDate = formatEmailDate(ticket.created_at);
      const origAttHtml = renderThreadAttachmentLinks(
        parseAttachmentUrlList(ticket.attachment_urls),
      );
      threadCards.push(`
        <tr>
          <td>
            <div style="background-color:#ffffff; border:1px solid #e2e8f0; border-left:3px solid #64748b; border-radius:8px; overflow:hidden;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                <tr>
                  <td class="dcc-thread-card" style="padding:14px 18px;">
                    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                      <tr>
                        <td width="28" valign="middle" style="width:28px; vertical-align:middle;">
                          ${renderAvatarCircle(getInitials(requesterDisplay), "#475569", 28)}
                        </td>
                        <td valign="middle" style="padding-left:10px; vertical-align:middle;">
                          <div style="font-size:13px; font-weight:600; color:#0f172a; line-height:1.3;">
                            ${escapeEmailHtml(requesterDisplay)}${renderPillBadge({
                              label: "Original Request",
                              bg: "#f1f5f9",
                              color: "#475569",
                              border: "#cbd5e1",
                            })}
                          </div>
                          ${
                            origDate
                              ? `<div style="font-size:11px; color:#64748b; line-height:1.3; margin-top:1px;">${escapeEmailHtml(origDate)}</div>`
                              : ""
                          }
                        </td>
                      </tr>
                    </table>
                    <div class="dcc-prose" style="padding-top:10px; font-size:13px; color:#334155; line-height:1.55; word-break:break-word;">
                      ${originalDescriptionHtml}
                    </div>
                    ${origAttHtml}
                  </td>
                </tr>
              </table>
            </div>
          </td>
        </tr>`);
    }

    const threadSeparatorRow = `
      <tr>
        <td height="10" style="height:10px; line-height:10px; font-size:0;">&nbsp;</td>
      </tr>`;

    const belowCardTitle =
      commentsToShow.length > 0
        ? includeHistory === "full"
          ? "Conversation History"
          : "Latest Update & Original Request"
        : "Original Request";

    const belowCardHtml =
      threadCards.length > 0
        ? `
          <div style="font-size:11px; font-weight:700; text-transform:uppercase; letter-spacing:0.7px; color:#64748b; padding:0 2px 10px 2px;">
            ${belowCardTitle}
          </div>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
            ${threadCards.join(threadSeparatorRow)}
          </table>`
        : "";

    const companyFooterHtml = formatCompanyFooterHtml(companyFooter);
    const bodySectionsHtml = `
      <tr>
        <td class="dcc-card-body" style="padding:20px 22px; background-color:#ffffff; font-size:14px; line-height:1.6; color:#1e293b;">
          <p style="margin:0 0 10px 0;">Hi ${escapeEmailHtml(requesterDisplay)},</p>
          <div class="dcc-prose" style="margin:0 0 12px 0;">${introHtml}</div>
          <div style="margin:12px 0; padding:12px 14px; background-color:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; font-size:13px; color:#334155;">
            <div><strong>New Reference:</strong> #${escapeEmailHtml(ticket.ticket_number)}</div>
            <div><strong>Previous Zendesk ID:</strong> #${escapeEmailHtml(ticket.zendesk_ticket_id)}</div>
            <div><strong>Current Status:</strong> ${escapeEmailHtml(ticket.status)}</div>
          </div>
          <p style="margin:0; color:#475569;">Please <strong style="color:#1e293b;">reply directly to this email</strong> (keeping <strong>[#${escapeEmailHtml(ticket.ticket_number)}]</strong> in the subject line) to continue this conversation or send attachments.</p>
          ${companyFooterHtml}
        </td>
      </tr>`;

    const html = renderEmailDocument({
      title: `Ticket #${ticket.ticket_number} - ${cleanSub}`,
      emailType: "zendesk-continuation",
      accentColor: "#2563eb",
      ticketNumber: ticket.ticket_number,
      subject: cleanSub,
      headerBadge: getStatusBadgeStyle(ticket.status),
      bodySectionsHtml,
      cardFooterHtml: `Please keep the reference <strong style="color:#334155;">[#${escapeEmailHtml(ticket.ticket_number)}]</strong> in the subject line so your reply threads directly onto this ticket.`,
      belowCardHtml,
    });

    await transporter.sendMail({
      from: `"${safeFromName}" <${fromEmail}>`,
      replyTo: replyTo || fromEmail,
      to: recipientEmail,
      ...(externalCcs.length > 0 ? { cc: externalCcs } : {}),
      subject,
      html,
      messageId: handoffMessageId,
      headers,
    });

    // Save internal System audit row holding handoffMessageId so future replies match
    // AND re-runs are strictly idempotent (cannot double-email the same ticket).
    await prisma.$transaction([
      prisma.ticket_comments.create({
        data: {
          ticket_id: ticket.id,
          user_id: null,
          comment_text: `Zendesk continuation email sent to ${recipientEmail} for ticket #${ticket.ticket_number} (Zendesk #${ticket.zendesk_ticket_id}).`,
          comment_type: "System",
          is_internal: true,
          email_message_id: handoffMessageId,
        },
      }),
      ...(ticket.email_thread_id
        ? []
        : [
            prisma.tickets.update({
              where: { id: ticket.id },
              data: {
                email_thread_id: handoffMessageId,
                updated_at: ticket.updated_at || new Date(),
              },
            }),
          ]),
    ]);

    console.log(
      `📧 Sent Zendesk continuation email for #${ticket.ticket_number} -> ${recipientEmail}`,
    );
    return { sent: true, messageId: handoffMessageId };
  }

  /**
   * Returns counts of Zendesk-imported tickets eligible for continuation emails
   * and legacy tickets missing the ZEN- prefix, so admins can preview before sending.
   */
  static async getContinuationEmailSummary(): Promise<ZendeskContinuationSummary> {
    const [{ fromEmail, internalInboxSet }, users, allZendeskTickets, sentRows] =
      await Promise.all([
        this.getSupportEmailAddresses(),
        prisma.users.findMany({ select: { email: true } }),
        prisma.tickets.findMany({
          where: { zendesk_ticket_id: { not: null } },
          select: {
            id: true,
            ticket_number: true,
            zendesk_ticket_id: true,
            subject: true,
            status: true,
            customer_email: true,
            customers: { select: { email: true } },
          },
        }),
        prisma.ticket_comments.findMany({
          where: {
            email_message_id: { contains: "-zendesk-handoff-" },
          },
          select: { ticket_id: true },
        }),
      ]);

    const agentEmailSet = new Set(
      users.map((u) => u.email.trim().toLowerCase()).filter(Boolean),
    );
    const notifiedTicketIds = new Set(sentRows.map((r) => r.ticket_id));
    const allowedSet = getAllowedEmailSet();

    let legacyNumberCount = 0;
    let activeZendeskTickets = 0;
    let alreadyNotifiedCount = 0;
    let eligibleCount = 0;
    let skippedNoOrInvalidEmailCount = 0;
    let skippedBlockedByWhitelistCount = 0;
    const sampleEligible: ZendeskContinuationSummary["sampleEligible"] = [];

    for (const t of allZendeskTickets) {
      if (!t.zendesk_ticket_id) continue;
      if (t.ticket_number !== generateZendeskTicketNumber(t.zendesk_ticket_id)) {
        legacyNumberCount += 1;
      }

      if (!ACTIVE_STATUS_SET.has(t.status)) continue;
      activeZendeskTickets += 1;

      if (notifiedTicketIds.has(t.id)) {
        alreadyNotifiedCount += 1;
        continue;
      }

      const candidateEmails = normalizeUniqueEmails([
        t.customer_email,
        t.customers?.email,
      ]);
      const validRecipients = candidateEmails.filter((email) =>
        this.isEligibleCustomerRecipient(email, internalInboxSet, agentEmailSet),
      );

      if (validRecipients.length === 0) {
        skippedNoOrInvalidEmailCount += 1;
        continue;
      }

      const recipientEmail = validRecipients[0];
      if (!isEmailAllowed(recipientEmail)) {
        skippedBlockedByWhitelistCount += 1;
        continue;
      }

      eligibleCount += 1;
      if (sampleEligible.length < 5) {
        sampleEligible.push({
          id: t.id,
          ticket_number: t.ticket_number,
          zendesk_ticket_id: t.zendesk_ticket_id,
          subject: t.subject,
          customer_email: recipientEmail,
          status: t.status,
        });
      }
    }

    return {
      totalZendeskTickets: allZendeskTickets.length,
      legacyNumberCount,
      activeZendeskTickets,
      alreadyNotifiedCount,
      eligibleCount,
      skippedNoOrInvalidEmailCount,
      skippedBlockedByWhitelistCount,
      customerEmailsDisabled: process.env.DISABLE_CUSTOMER_EMAILS === "true",
      whitelistActive: allowedSet !== null,
      whitelistCount: allowedSet ? allowedSet.size : 0,
      supportEmail: fromEmail,
      sampleEligible,
    };
  }

  /**
   * Sends continuation emails in the background for eligible active imported Zendesk tickets
   * that have not yet received a handoff email.
   */
  static async sendPendingContinuationEmails(
    options?: ZendeskContinuationEmailOptions,
  ): Promise<ZendeskEmailJobSummary & { alreadyRunning?: boolean }> {
    if (this.isSendingEmails) {
      return { alreadyRunning: true, ...this.lastEmailJob };
    }

    const includeHistory: "latest" | "full" =
      options?.includeHistory === "full" ? "full" : "latest";

    this.isSendingEmails = true;
    this.lastEmailJob = {
      status: "running",
      startedAt: new Date().toISOString(),
      totalEligible: 0,
      sent: 0,
      skipped: 0,
      failed: 0,
      includeHistory,
    };

    try {
      const [{ internalInboxSet }, users, sentRows] = await Promise.all([
        this.getSupportEmailAddresses(),
        prisma.users.findMany({ select: { email: true } }),
        prisma.ticket_comments.findMany({
          where: { email_message_id: { contains: "-zendesk-handoff-" } },
          select: { ticket_id: true },
        }),
      ]);
      const agentEmailSet = new Set(
        users.map((u) => u.email.trim().toLowerCase()).filter(Boolean),
      );
      const notifiedIds = new Set(sentRows.map((r) => r.ticket_id));

      const whereClause: any = {
        zendesk_ticket_id: { not: null },
        status: { in: ACTIVE_TICKET_STATUSES },
      };
      if (Array.isArray(options?.ticketIds) && options.ticketIds.length > 0) {
        whereClause.id = { in: options.ticketIds.map(Number).filter(Boolean) };
      }

      const candidates = await prisma.tickets.findMany({
        where: whereClause,
        select: { id: true },
        orderBy: { created_at: "desc" },
      });

      const pending = candidates.filter((t) => !notifiedIds.has(t.id));
      this.lastEmailJob.totalEligible = pending.length;
      await this.persistEmailJob(this.lastEmailJob);

      for (let i = 0; i < pending.length; i++) {
        try {
          const outcome = await this.sendContinuationEmailForTicket(
            pending[i].id,
            {
              includeHistory,
              customMessage: options?.customMessage,
              internalInboxSet,
              agentEmailSet,
            },
          );
          if (outcome.sent) {
            this.lastEmailJob.sent += 1;
            await sleep(400); // Gentle SMTP throttle
          } else {
            this.lastEmailJob.skipped += 1;
          }
        } catch (err: any) {
          this.lastEmailJob.failed += 1;
          console.error(
            `❌ Failed sending continuation email for ticket ID ${pending[i].id}:`,
            err?.message || err,
          );
        }

        if ((i + 1) % 10 === 0) {
          await this.persistEmailJob(this.lastEmailJob);
        }
      }

      this.lastEmailJob.status = "completed";
      this.lastEmailJob.finishedAt = new Date().toISOString();
      await this.persistEmailJob(this.lastEmailJob);
      return { ...this.lastEmailJob };
    } catch (err: any) {
      this.lastEmailJob.status = "failed";
      this.lastEmailJob.finishedAt = new Date().toISOString();
      this.lastEmailJob.error = err?.message || "Failed to send continuation emails";
      await this.persistEmailJob(this.lastEmailJob);
      throw err;
    } finally {
      this.isSendingEmails = false;
    }
  }

  /**
   * Backfills existing imported Zendesk tickets so their ticket_number becomes ZEN-<zendesk_ticket_id>.
   * Safely skips and reports any conflict where another row already holds that ticket_number.
   */
  static async backfillZendeskTicketNumbers(): Promise<ZendeskBackfillResult> {
    const zendeskTickets = await prisma.tickets.findMany({
      where: { zendesk_ticket_id: { not: null } },
      select: {
        id: true,
        ticket_number: true,
        zendesk_ticket_id: true,
        updated_at: true,
      },
    });

    const result: ZendeskBackfillResult = {
      totalZendeskTickets: zendeskTickets.length,
      alreadyPrefixed: 0,
      updated: 0,
      conflicts: [],
    };

    const targetNumbers = Array.from(
      new Set(
        zendeskTickets
          .filter((t) => t.zendesk_ticket_id)
          .map((t) => generateZendeskTicketNumber(t.zendesk_ticket_id!)),
      ),
    );
    const existingOwners = targetNumbers.length
      ? await prisma.tickets.findMany({
          where: { ticket_number: { in: targetNumbers } },
          select: { id: true, ticket_number: true },
        })
      : [];
    const ownerByNumber = new Map<string, number>();
    for (const row of existingOwners) {
      ownerByNumber.set(row.ticket_number.toUpperCase(), row.id);
    }

    for (const t of zendeskTickets) {
      if (!t.zendesk_ticket_id) continue;
      const targetNumber = generateZendeskTicketNumber(t.zendesk_ticket_id);
      if (t.ticket_number === targetNumber) {
        result.alreadyPrefixed += 1;
        continue;
      }

      const ownerId = ownerByNumber.get(targetNumber.toUpperCase());
      if (ownerId && ownerId !== t.id) {
        result.conflicts.push({
          ticketId: t.id,
          zendeskTicketId: t.zendesk_ticket_id,
          currentNumber: t.ticket_number,
          targetNumber,
          reason: `Ticket ID ${ownerId} already uses ${targetNumber}`,
        });
        continue;
      }

      await prisma.tickets.update({
        where: { id: t.id },
        data: {
          ticket_number: targetNumber,
          updated_at: t.updated_at || new Date(),
        },
      });
      ownerByNumber.delete(t.ticket_number.toUpperCase());
      ownerByNumber.set(targetNumber.toUpperCase(), t.id);
      result.updated += 1;
    }

    return result;
  }

  /**
   * Initial / Catch-up Import via Zendesk Search Export API.
   * Assigns ZEN-<zendesk_ticket_id> as ticket_number, prevents duplicates & alert storms,
   * and optionally sends one consolidated continuation email per active ticket.
   */
  static async importTickets(options?: ZendeskImportOptions) {
    if (this.isImporting) {
      return {
        alreadyRunning: true,
        ...(await this.getImportStatus()),
      };
    }

    const validSet = new Set<string>(VALID_ZENDESK_STATUSES);
    let excludedStatuses = Array.isArray(options?.excludedStatuses)
      ? Array.from(
          new Set(
            options!.excludedStatuses
              .map((s) => String(s).trim().toLowerCase())
              .filter((s) => validSet.has(s)),
          ),
        )
      : ["closed"];

    if (options?.excludeSolved && !excludedStatuses.includes("solved")) {
      excludedStatuses.push("solved");
    }
    if (
      !Array.isArray(options?.excludedStatuses) &&
      !excludedStatuses.includes("closed")
    ) {
      excludedStatuses.push("closed");
    }

    let createdFromDate: Date | null = null;
    if (options?.createdFrom) {
      const parsed = new Date(options.createdFrom);
      if (!Number.isNaN(parsed.getTime())) {
        createdFromDate = parsed;
      }
    }

    const syncExistingNumbers = options?.syncExistingNumbers !== false;
    const sendCustomerEmail = options?.sendCustomerEmail === true;
    const emailIncludeHistory: "latest" | "full" =
      options?.emailIncludeHistory === "full" ? "full" : "latest";

    this.isImporting = true;
    this.lastImportSummary = {
      status: "running",
      startedAt: new Date().toISOString(),
      imported: 0,
      updatedExisting: 0,
      skipped: 0,
      failed: 0,
      totalScanned: 0,
      totalExpected: null,
      commentsImported: 0,
      attachmentsUploaded: 0,
      attachmentsFailed: 0,
      emailsSent: 0,
      emailsSkipped: 0,
      emailsFailed: 0,
      createdFrom: createdFromDate ? createdFromDate.toISOString() : null,
      excludedStatuses,
      syncExistingNumbers,
      sendCustomerEmail,
      emailIncludeHistory,
    };

    try {
      await this.persistImportSummary(this.lastImportSummary);
      console.log(
        `Starting Zendesk Ticket Import (createdFrom=${this.lastImportSummary.createdFrom || "ALL"}, excluded=${excludedStatuses.join(",") || "NONE"}, syncExistingNumbers=${syncExistingNumbers}, sendCustomerEmail=${sendCustomerEmail})...`,
      );

      const queryParts: string[] = [
        "-status:deleted",
        ...excludedStatuses.map((s) => `-status:${s}`),
      ];
      if (createdFromDate) {
        const zendeskIso = createdFromDate
          .toISOString()
          .replace(/\.\d{3}Z$/, "Z");
        queryParts.push(`created>=${zendeskIso}`);
      }
      const query = queryParts.join(" ").trim();

      // Fetch expected total count up front for an accurate progress bar
      try {
        const countRes = await safeAxios(
          `${ZENDESK_DOMAIN}/api/v2/search/count.json?query=${encodeURIComponent(`type:ticket ${query}`)}`,
        );
        const countVal = Number(countRes.data?.count);
        if (Number.isFinite(countVal) && countVal >= 0) {
          this.lastImportSummary.totalExpected = countVal;
          await this.persistImportSummary(this.lastImportSummary);
        }
      } catch (countErr: any) {
        console.warn(
          "⚠️ Could not fetch Zendesk expected ticket count:",
          countErr?.message || countErr,
        );
      }

      const [slaPriorities, users, customers, categories, supportInfo] =
        await Promise.all([
          prisma.sla_configurations.findMany({ where: { is_active: true } }),
          prisma.users.findMany(),
          prisma.customers.findMany(),
          prisma.categories.findMany({ where: { is_active: true } }),
          this.getSupportEmailAddresses(),
        ]);

      const slaPriorityMap: Record<string, any> = {};
      slaPriorities.forEach((p) => {
        slaPriorityMap[p.priority] = p;
      });
      const fallbackSlaConfig =
        slaPriorityMap["Medium"] ?? slaPriorityMap["Low"] ?? slaPriorities[0];

      if (!fallbackSlaConfig) {
        throw new Error(
          "No active SLA configuration found to assign imported tickets.",
        );
      }

      const userEmailMap: Record<string, number> = {};
      const agentEmailSet = new Set<string>();
      users.forEach((u) => {
        const lower = u.email.trim().toLowerCase();
        userEmailMap[lower] = u.id;
        agentEmailSet.add(lower);
      });

      const customerEmailMap: Record<string, number> = {};
      const customerDomainMap: Record<string, number> = {};
      customers.forEach((c) => {
        const emailLower = c.email?.trim().toLowerCase();
        if (!emailLower) return;
        customerEmailMap[emailLower] = c.id;
        const domain = emailLower.split("@")[1];
        if (isCorporateDomain(domain) && !customerDomainMap[domain]) {
          customerDomainMap[domain] = c.id;
        }
      });

      const categoryNameMap: Record<string, number> = {};
      categories.forEach((cat) => {
        if (cat.category_name) {
          categoryNameMap[cat.category_name.trim().toLowerCase()] = cat.id;
        }
      });

      const userMap: Record<number, UserMapEntry> = {};
      const excludedSet = new Set([...excludedStatuses, "deleted"]);
      const seenUrls = new Set<string>();
      let url: string | null =
        `${ZENDESK_DOMAIN}/api/v2/search/export.json?filter[type]=ticket&page[size]=100&query=${encodeURIComponent(query)}`;

      while (url && !seenUrls.has(url)) {
        seenUrls.add(url);
        const response = await safeAxios(url);
        const tickets = response.data?.results || response.data?.tickets || [];

        (response.data?.users || []).forEach((u: any) => {
          userMap[u.id] = {
            email: u.email ? String(u.email).trim().toLowerCase() : undefined,
            name: u.name ? String(u.name).trim() : undefined,
          };
        });

        for (const t of tickets) {
          this.lastImportSummary.totalScanned += 1;

          const zendeskTicketId = Number(t?.id);
          if (!Number.isSafeInteger(zendeskTicketId) || zendeskTicketId <= 0) {
            this.lastImportSummary.failed += 1;
            continue;
          }

          const statusLower = String(t.status || "").trim().toLowerCase();
          if (excludedSet.has(statusLower)) {
            this.lastImportSummary.skipped += 1;
            continue;
          }

          const createdAt = t.created_at ? new Date(t.created_at) : new Date();
          if (createdFromDate && createdAt < createdFromDate) {
            this.lastImportSummary.skipped += 1;
            continue;
          }

          const zenTicketNumber = truncate(
            generateZendeskTicketNumber(zendeskTicketId),
            50,
          );

          try {
            const exists = await prisma.tickets.findFirst({
              where: {
                OR: [
                  { zendesk_ticket_id: zendeskTicketId },
                  { ticket_number: zenTicketNumber },
                ],
              },
              select: {
                id: true,
                ticket_number: true,
                zendesk_ticket_id: true,
                status: true,
                updated_at: true,
              },
            });

            if (exists) {
              let didUpdate = false;
              if (
                syncExistingNumbers &&
                (exists.ticket_number !== zenTicketNumber ||
                  exists.zendesk_ticket_id !== zendeskTicketId)
              ) {
                const owner = await prisma.tickets.findFirst({
                  where: {
                    ticket_number: zenTicketNumber,
                    id: { not: exists.id },
                  },
                  select: { id: true },
                });
                if (!owner) {
                  await prisma.tickets.update({
                    where: { id: exists.id },
                    data: {
                      ticket_number: zenTicketNumber,
                      zendesk_ticket_id: zendeskTicketId,
                      updated_at: exists.updated_at || new Date(),
                    },
                  });
                  didUpdate = true;
                  this.lastImportSummary.updatedExisting += 1;
                }
              }
              if (!didUpdate) {
                this.lastImportSummary.skipped += 1;
              }

              if (sendCustomerEmail && ACTIVE_STATUS_SET.has(exists.status)) {
                try {
                  const emailOutcome =
                    await this.sendContinuationEmailForTicket(exists.id, {
                      includeHistory: emailIncludeHistory,
                      customMessage: options?.customEmailMessage,
                      internalInboxSet: supportInfo.internalInboxSet,
                      agentEmailSet,
                    });
                  if (emailOutcome.sent) {
                    this.lastImportSummary.emailsSent += 1;
                    await sleep(400);
                  } else {
                    this.lastImportSummary.emailsSkipped += 1;
                  }
                } catch (mailErr: any) {
                  this.lastImportSummary.emailsFailed += 1;
                  console.error(
                    `❌ Failed continuation email for existing ticket ${zenTicketNumber}:`,
                    mailErr?.message || mailErr,
                  );
                }
              }

              continue;
            }

            let email = t?.via?.source?.from?.address
              ? String(t.via.source.from.address).trim().toLowerCase()
              : undefined;
            let name = t?.via?.source?.from?.name
              ? String(t.via.source.from.name).trim()
              : undefined;

            if ((!email || !name) && t.requester_id) {
              const reqUser = await this.resolveZendeskUser(
                t.requester_id,
                userMap,
              );
              email = email || reqUser?.email;
              name = name || reqUser?.name;
            }

            // Customer match: exact email first, then corporate domain only (never free webmail)
            let customerId: number | null = null;
            if (email) {
              customerId = customerEmailMap[email] || null;
              if (!customerId && email.includes("@")) {
                const domain = email.split("@")[1];
                if (isCorporateDomain(domain)) {
                  customerId = customerDomainMap[domain] || null;
                }
              }
            }

            // Assignee match by email
            let assigneeId: number | null = null;
            const zendeskAssignee = await this.resolveZendeskUser(
              t.assignee_id,
              userMap,
            );
            if (zendeskAssignee?.email) {
              assigneeId = userEmailMap[zendeskAssignee.email] || null;
            }

            // Category match by Zendesk type or tag
            let categoryId: number | null = null;
            if (t.type) {
              categoryId =
                categoryNameMap[String(t.type).trim().toLowerCase()] || null;
            }
            if (!categoryId && Array.isArray(t.tags)) {
              for (const tag of t.tags) {
                const matched =
                  categoryNameMap[String(tag).trim().toLowerCase()];
                if (matched) {
                  categoryId = matched;
                  break;
                }
              }
            }

            const priorityKey = String(t.priority || "").trim().toLowerCase();
            const slaPriorityName =
              ZENDESK_TO_SLA_PRIORITY[priorityKey] || "Medium";
            const slaConfig =
              slaPriorityMap[slaPriorityName] ?? fallbackSlaConfig;

            const formattedStatus = mapZendeskStatus(t.status);
            const updatedAt = t.updated_at ? new Date(t.updated_at) : createdAt;
            const resolvedAt =
              formattedStatus === "Resolved"
                ? t.solved_at
                  ? new Date(t.solved_at)
                  : updatedAt
                : null;
            const closedAt = formattedStatus === "Closed" ? updatedAt : null;

            const rawDescription = String(t.description || "");
            const plainDescription = stripHtmlToPlain(rawDescription);
            const sortDescription = plainDescription
              ? truncate(plainDescription, 200)
              : null;

            const ticket = await prisma.tickets.create({
              data: {
                ticket_number: zenTicketNumber,
                subject: truncate(t.subject || "No Subject", 500),
                zendesk_ticket_id: zendeskTicketId,
                description: rawDescription,
                email_body_text: rawDescription,
                sort_description: sortDescription,
                priority: slaConfig.id,
                status: formattedStatus,
                source: formatChannelSource(t.via?.channel),
                tags: Array.isArray(t.tags)
                  ? truncate(t.tags.join(","), 500)
                  : null,
                category_id: categoryId,
                customer_id: customerId,
                assigned_agent_id: assigneeId,
                created_at: createdAt,
                updated_at: updatedAt,
                resolved_at: resolvedAt,
                closed_at: closedAt,
                customer_email: email ? truncate(email, 255) : null,
                customer_name: name ? truncate(name, 255) : null,
              },
            });

            this.lastImportSummary.imported += 1;
            console.log(`Ticket Imported: ${zenTicketNumber}`);

            let commentMeta: Awaited<
              ReturnType<typeof ZendeskTicketImportService.importComments>
            > | null = null;
            try {
              commentMeta = await this.importComments(
                t,
                ticket.id,
                userMap,
                customerEmailMap,
                customerDomainMap,
                userEmailMap,
                supportInfo.internalInboxSet,
                email || null,
              );
              this.lastImportSummary.commentsImported +=
                commentMeta.commentsImported;
              this.lastImportSummary.attachmentsUploaded +=
                commentMeta.attachmentsUploaded;
              this.lastImportSummary.attachmentsFailed +=
                commentMeta.attachmentsFailed;
            } catch (commentErr: any) {
              console.error(
                `❌ Comment import failed for ${zenTicketNumber}:`,
                commentErr?.message || commentErr,
              );
            }

            const ticketPatch: Record<string, any> = {
              created_at: createdAt,
              updated_at: updatedAt,
            };
            if (commentMeta) {
              if (commentMeta.initialDescriptionHtml) {
                ticketPatch.description = commentMeta.initialDescriptionHtml;
                ticketPatch.sort_description =
                  buildSortPreview(
                    commentMeta.initialPlainText ||
                      commentMeta.initialDescriptionHtml,
                    30,
                    200,
                  ) || sortDescription;
              }
              if (commentMeta.initialPlainText) {
                ticketPatch.email_body_text = commentMeta.initialPlainText;
              }
              if (commentMeta.initialAttachmentUrls.length > 0) {
                ticketPatch.attachment_urls = JSON.stringify(
                  commentMeta.initialAttachmentUrls,
                );
              }
              if (commentMeta.firstAgentReplyAt) {
                ticketPatch.first_response_at = commentMeta.firstAgentReplyAt;
              }
              if (commentMeta.originalMessageId) {
                ticketPatch.original_email_message_id = truncate(
                  commentMeta.originalMessageId,
                  255,
                );
              }
              if (
                commentMeta.latestThreadMessageId ||
                commentMeta.originalMessageId
              ) {
                ticketPatch.email_thread_id = truncate(
                  commentMeta.latestThreadMessageId ||
                    commentMeta.originalMessageId,
                  255,
                );
              }
              if (commentMeta.sortComment) {
                ticketPatch.sort_comment = commentMeta.sortComment;
              }
            }

            await prisma.tickets.update({
              where: { id: ticket.id },
              data: ticketPatch,
            });

            await this.createImportedTicketSLAHistory({
              ticketId: ticket.id,
              slaConfig,
              createdAt,
              updatedAt,
              status: formattedStatus,
              firstAgentReplyAt: commentMeta?.firstAgentReplyAt || null,
            }).catch((slaErr) => {
              console.error(
                `SLA history generation error for ${zenTicketNumber}:`,
                slaErr,
              );
            });

            if (sendCustomerEmail && ACTIVE_STATUS_SET.has(formattedStatus)) {
              try {
                const emailOutcome =
                  await this.sendContinuationEmailForTicket(ticket.id, {
                    includeHistory: emailIncludeHistory,
                    customMessage: options?.customEmailMessage,
                    internalInboxSet: supportInfo.internalInboxSet,
                    agentEmailSet,
                  });
                if (emailOutcome.sent) {
                  this.lastImportSummary.emailsSent += 1;
                  await sleep(400);
                } else {
                  this.lastImportSummary.emailsSkipped += 1;
                }
              } catch (mailErr: any) {
                this.lastImportSummary.emailsFailed += 1;
                console.error(
                  `❌ Failed continuation email for ${zenTicketNumber}:`,
                  mailErr?.message || mailErr,
                );
              }
            }
          } catch (ticketErr: any) {
            if (ticketErr?.code === "P2002") {
              this.lastImportSummary.skipped += 1;
              console.warn(
                `⏭️ Skipped duplicate ticket ${zenTicketNumber} (unique constraint)`,
              );
            } else {
              this.lastImportSummary.failed += 1;
              console.error(
                `❌ Failed to import Zendesk ticket ${zenTicketNumber}:`,
                ticketErr?.message || ticketErr,
              );
            }
          }

          if (this.lastImportSummary.totalScanned % 10 === 0) {
            await this.persistImportSummary(this.lastImportSummary);
          }
        }

        url = response.data?.meta?.has_more
          ? response.data?.links?.next || null
          : response.data?.next_page || null;
      }

      this.lastImportSummary.status = "completed";
      this.lastImportSummary.finishedAt = new Date().toISOString();
      await this.persistImportSummary(this.lastImportSummary);
      console.log(
        `Zendesk Ticket Import Completed: imported=${this.lastImportSummary.imported}, updatedExisting=${this.lastImportSummary.updatedExisting}, skipped=${this.lastImportSummary.skipped}, failed=${this.lastImportSummary.failed}, emailsSent=${this.lastImportSummary.emailsSent}`,
      );
      return await this.getImportStatus();
    } catch (error: any) {
      this.lastImportSummary.status = "failed";
      this.lastImportSummary.finishedAt = new Date().toISOString();
      this.lastImportSummary.error = error?.message || "Unknown import error";
      await this.persistImportSummary(this.lastImportSummary);
      console.error("Ticket Import Error:", error?.message || error);
      throw error;
    } finally {
      this.isImporting = false;
    }
  }
}
