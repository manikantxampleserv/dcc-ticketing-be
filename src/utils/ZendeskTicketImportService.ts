import axios from "axios";
import { PrismaClient } from "@prisma/client";
// import ExcelJS from "exceljs";
// import { uploadToBackblaze } from "types/uploadBackblaze";
import { uploadFile } from "./blackbaze";
import { generateTicketNumber } from "./GenerateTicket";
import { generateSLAHistory } from "../v1/controllers/ticketController.controller";
import pLimit from "p-limit";

const limit = pLimit(2); // max 2 parallel requests

const prisma = new PrismaClient();

const ZENDESK_DOMAIN =
  process.env.ZENDESK_DOMAIN || "https://dcctz.zendesk.com";
const ZENDESK_CLIENT_ID = process.env.ZENDESK_CLIENT_ID || "";
const ZENDESK_CLIENT_SECRET = process.env.ZENDESK_CLIENT_SECRET || "";

// Token cache in memory
let cachedAccessToken: string | null = null;
let tokenExpiresAt = 0;

const getZendeskAccessToken = async (forceRefresh = false): Promise<string> => {
  const now = Date.now();

  // Return cached token if still valid (with a 60-second safety buffer)
  if (!forceRefresh && cachedAccessToken && now < tokenExpiresAt - 60_000) {
    return cachedAccessToken;
  }

  if (!ZENDESK_CLIENT_ID || !ZENDESK_CLIENT_SECRET) {
    throw new Error(
      "Missing ZENDESK_CLIENT_ID or ZENDESK_CLIENT_SECRET in environment variables."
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
    }
  );

  cachedAccessToken = response.data.access_token;
  // expires_in is returned in seconds (typically 3600)
  const expiresInMs = (response.data.expires_in || 3600) * 1000;
  tokenExpiresAt = now + expiresInMs;

  return cachedAccessToken!;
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

// Zendesk → SLA Priority Mapping
const zendeskToSLAPriority: any = {
  urgent: "Critical",
  high: "High",
  normal: "Medium",
  low: "Low",
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let lastRequestTime = 0;

const safeAxios = async (url: string, options: any = {}, retries = 5) => {
  let tokenRefreshed = false;

  while (retries > 0) {
    try {
      // ✅ GLOBAL THROTTLE (200ms gap)
      const now = Date.now();
      const diff = now - lastRequestTime;

      if (diff < 200) {
        await sleep(200 - diff);
      }

      lastRequestTime = Date.now();

      // Get valid Bearer token
      const token = await getZendeskAccessToken();

      return await axios.get(url, {
        ...options,
        headers: {
          ...options.headers,
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
        },
      });
    } catch (err: any) {
      // Handle Rate Limiting (429)
      if (err.response?.status === 429) {
        const retryAfter = err.response.headers["retry-after"];
        const wait = retryAfter ? Number(retryAfter) * 1000 : 10000;

        console.log(`429 → waiting ${wait / 1000}s`);
        await sleep(wait);
        retries--;
      } 
      // Handle Expired Token Mid-Run (401)
      else if (err.response?.status === 401 && !tokenRefreshed) {
        console.log("401 → refreshing Zendesk OAuth token...");
        await getZendeskAccessToken(true);
        tokenRefreshed = true;
      } 
      else {
        throw err;
      }
    }
  }

  throw new Error("Max retries exceeded");
};
const INITIAL_IMPORT_SETTING_KEY = "zendesk_initial_import_info";
const VALID_ZENDESK_STATUSES = [
  "new",
  "open",
  "pending",
  "hold",
  "solved",
  "closed",
] as const;

export interface ZendeskImportSummary {
  status: "idle" | "running" | "completed" | "failed";
  startedAt?: string;
  finishedAt?: string;
  imported: number;
  skipped: number;
  failed: number;
  totalScanned: number;
  createdFrom?: string | null;
  excludedStatuses: string[];
  error?: string;
}

export class ZendeskTicketImportService {
  private static isImporting = false;
  private static lastImportSummary: ZendeskImportSummary = {
    status: "idle",
    imported: 0,
    skipped: 0,
    failed: 0,
    totalScanned: 0,
    createdFrom: null,
    excludedStatuses: ["closed"],
  };

  private static async persistImportSummary(summary: ZendeskImportSummary) {
    try {
      await prisma.system_settings.upsert({
        where: { setting_key: INITIAL_IMPORT_SETTING_KEY },
        create: {
          setting_key: INITIAL_IMPORT_SETTING_KEY,
          setting_value: JSON.stringify(summary),
          description: "Last Zendesk initial ticket import summary",
          data_type: "JSON",
        },
        update: {
          setting_value: JSON.stringify(summary),
          updated_at: new Date(),
        },
      });
    } catch (err) {
      console.warn("⚠️ Failed to persist Zendesk import summary:", err);
    }
  }

  static async getImportStatus(): Promise<
    ZendeskImportSummary & { isImporting: boolean }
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

    return {
      ...this.lastImportSummary,
      isImporting: this.isImporting,
    };
  }

  private static async resolveZendeskUser(
    zendeskUserId: number | null | undefined,
    userMap: Record<number, { email?: string; name?: string }>,
  ) {
    if (!zendeskUserId) return null;
    if (userMap[zendeskUserId]) return userMap[zendeskUserId];
    try {
      const res = await safeAxios(
        `${ZENDESK_DOMAIN}/api/v2/users/${zendeskUserId}.json`,
      );
      const u = res.data?.user;
      if (u) {
        userMap[zendeskUserId] = {
          email: u.email?.toLowerCase(),
          name: u.name,
        };
        return userMap[zendeskUserId];
      }
    } catch {
      // Ignore unresolvable Zendesk user IDs
    }
    return null;
  }

  /*********** Initial Import via Zendesk Search Export API *******/
  static async importTickets(options?: {
    createdFrom?: string | null;
    excludedStatuses?: string[];
    excludeSolved?: boolean;
  }) {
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

    this.isImporting = true;
    this.lastImportSummary = {
      status: "running",
      startedAt: new Date().toISOString(),
      imported: 0,
      skipped: 0,
      failed: 0,
      totalScanned: 0,
      createdFrom: createdFromDate ? createdFromDate.toISOString() : null,
      excludedStatuses,
    };

    try {
      console.log(
        `Starting Zendesk Initial Ticket Import (createdFrom=${this.lastImportSummary.createdFrom || "ALL"}, excluded=${excludedStatuses.join(",") || "NONE"})...`,
      );

      const queryParts: string[] = excludedStatuses.map((s) => `-status:${s}`);
      if (createdFromDate) {
        queryParts.push(`created>=${createdFromDate.toISOString()}`);
      }
      const query = queryParts.join(" ").trim() || "type:ticket";
      let url: string | null =
        `${ZENDESK_DOMAIN}/api/v2/search/export.json?filter[type]=ticket&page[size]=100&query=${encodeURIComponent(query)}`;

      const slaPriorities = await prisma.sla_configurations.findMany({
        where: { is_active: true },
      });

      const slaPriorityMap: Record<string, number> = {};
      slaPriorities.forEach((p) => {
        slaPriorityMap[p.priority] = p.id;
      });
      const fallbackSlaId =
        slaPriorityMap["Medium"] ??
        slaPriorityMap["Low"] ??
        slaPriorities[0]?.id;

      if (!fallbackSlaId) {
        throw new Error(
          "No active SLA configuration found to assign imported tickets.",
        );
      }

      /* -------- LOAD USERS, CUSTOMERS & CATEGORIES ONCE -------- */

      const [users, customers, categories] = await Promise.all([
        prisma.users.findMany(),
        prisma.customers.findMany(),
        prisma.categories.findMany({ where: { is_active: true } }),
      ]);

      const userEmailMap: Record<string, number> = {};
      users.forEach((u) => {
        userEmailMap[u.email.toLowerCase()] = u.id;
      });

      const customerEmailMap: Record<string, number> = {};
      const customerDomainMap: Record<string, number> = {};
      customers.forEach((c) => {
        const emailLower = c.email?.toLowerCase();
        if (emailLower) customerEmailMap[emailLower] = c.id;
        const domain = emailLower?.split("@")[1];
        if (domain && !customerDomainMap[domain]) {
          customerDomainMap[domain] = c.id;
        }
      });

      const categoryNameMap: Record<string, number> = {};
      categories.forEach((cat) => {
        if (cat.category_name) {
          categoryNameMap[cat.category_name.trim().toLowerCase()] = cat.id;
        }
      });

      const userMap: Record<number, { email?: string; name?: string }> = {};
      const excludedSet = new Set(excludedStatuses);

      while (url) {
        const response = await safeAxios(url);
        const tickets = response.data?.results || response.data?.tickets || [];

        (response.data?.users || []).forEach((u: any) => {
          userMap[u.id] = {
            email: u.email?.toLowerCase(),
            name: u.name,
          };
        });

        for (const t of tickets) {
          this.lastImportSummary.totalScanned += 1;

          const statusLower = (t.status || "").toLowerCase();
          if (excludedSet.has(statusLower)) {
            this.lastImportSummary.skipped += 1;
            continue;
          }

          const createdAt = t.created_at ? new Date(t.created_at) : new Date();
          if (createdFromDate && createdAt < createdFromDate) {
            this.lastImportSummary.skipped += 1;
            continue;
          }

          try {
            const exists = await prisma.tickets.findFirst({
              where: { zendesk_ticket_id: Number(t.id) },
              select: { id: true },
            });

            if (exists) {
              this.lastImportSummary.skipped += 1;
              continue;
            }

            let email = t?.via?.source?.from?.address?.toLowerCase();
            let name = t?.via?.source?.from?.name;

            if (!email && t.requester_id) {
              const reqUser = await this.resolveZendeskUser(
                t.requester_id,
                userMap,
              );
              email = reqUser?.email;
              name = name || reqUser?.name;
            }

            /* -------- CUSTOMER EMAIL / DOMAIN MATCH -------- */

            let customerId: number | null = null;
            if (email) {
              customerId = customerEmailMap[email] || null;
              if (!customerId && email.includes("@")) {
                const domain = email.split("@")[1];
                customerId = customerDomainMap[domain] || null;
              }
            }

            /* -------- ASSIGNEE MATCH -------- */

            let assigneeId: number | null = null;
            const zendeskAssignee = await this.resolveZendeskUser(
              t.assignee_id,
              userMap,
            );

            if (zendeskAssignee?.email) {
              assigneeId = userEmailMap[zendeskAssignee.email] || null;
            }

            /* -------- CATEGORY MATCH -------- */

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

            const slaPriorityName = zendeskToSLAPriority[t.priority] || "Low";
            const slaPriorityId =
              slaPriorityMap[slaPriorityName] ?? fallbackSlaId;

            const formattedStatus = mapZendeskStatus(t.status);
            const updatedAt = t.updated_at
              ? new Date(t.updated_at)
              : createdAt;
            const resolvedAt =
              formattedStatus === "Resolved"
                ? t.solved_at
                  ? new Date(t.solved_at)
                  : updatedAt
                : null;
            const closedAt = formattedStatus === "Closed" ? updatedAt : null;
            const plainDescription = String(t.description || "")
              .replace(/<[^>]+>/g, " ")
              .replace(/\s+/g, " ")
              .trim();
            const sortDescription = plainDescription
              ? plainDescription.slice(0, 200)
              : null;

            const ticket = await prisma.tickets.create({
              data: {
                ticket_number: `ZD-${t.id}-${Date.now()}`,
                subject: t.subject || "No Subject",
                zendesk_ticket_id: Number(t.id),
                description: t.description || "",
                email_body_text: t.description || "",
                sort_description: sortDescription,
                priority: slaPriorityId,
                status: formattedStatus,
                source: t.via?.channel || "Email",
                tags: Array.isArray(t.tags) ? t.tags.join(",") : null,
                category_id: categoryId,
                customer_id: customerId,
                assigned_agent_id: assigneeId,
                created_at: createdAt,
                updated_at: updatedAt,
                resolved_at: resolvedAt,
                closed_at: closedAt,
                customer_email: email || null,
                customer_name: name || null,
              },
            });

            const finalTicketNumber = generateTicketNumber(ticket.id);

            if (formattedStatus !== "Resolved" && formattedStatus !== "Closed") {
              await generateSLAHistory(
                ticket.id,
                slaPriorityId,
                createdAt,
              ).catch((slaErr) =>
                console.error("SLA history generation error:", slaErr),
              );
            }

            this.lastImportSummary.imported += 1;
            console.log("Ticket Imported:", finalTicketNumber);

            const firstAgentReplyAt = await limit(() =>
              this.importComments(
                t.id,
                ticket.id,
                userMap,
                customerDomainMap,
                userEmailMap,
              ),
            );

            await prisma.tickets.update({
              where: { id: ticket.id },
              data: {
                ticket_number: finalTicketNumber,
                created_at: createdAt,
                updated_at: updatedAt,
                ...(firstAgentReplyAt
                  ? { first_response_at: firstAgentReplyAt }
                  : {}),
              },
            });
          } catch (ticketErr: any) {
            this.lastImportSummary.failed += 1;
            console.error(
              `❌ Failed to import Zendesk ticket ${t?.id}:`,
              ticketErr?.message || ticketErr,
            );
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
        `Zendesk Initial Ticket Import Completed: imported=${this.lastImportSummary.imported}, skipped=${this.lastImportSummary.skipped}, failed=${this.lastImportSummary.failed}`,
      );
      return await this.getImportStatus();
    } catch (error: any) {
      this.lastImportSummary.status = "failed";
      this.lastImportSummary.finishedAt = new Date().toISOString();
      this.lastImportSummary.error = error?.message || "Unknown import error";
      await this.persistImportSummary(this.lastImportSummary);
      console.error("Ticket Import Error:", error.message);
      throw error;
    } finally {
      this.isImporting = false;
    }
  }

  static async importComments(
    zendeskTicketId: number,
    localTicketId: number,
    userMap: any,
    customerDomainMap: any,
    userEmailMap: any,
  ): Promise<Date | null> {
    let firstAgentReplyAt: Date | null = null;
    try {
      const url = `${ZENDESK_DOMAIN}/api/v2/tickets/${zendeskTicketId}/comments.json`;

      // const response = await axios.get(url, { auth: AUTH });
      const response = await safeAxios(url);

      const comments = response.data.comments || [];
      for (const c of comments) {
        // ✅ prevent duplicate comments safely (only check message_id when present)
        const msgId = c.metadata?.system?.message_id;
        if (msgId) {
          const existsComment = await prisma.ticket_comments.findFirst({
            where: { email_message_id: msgId },
          });
          if (existsComment) continue;
        }

        let userId = null;
        let customerId = null;
        let attachmentUrls: string[] = [];

        const zendeskAuthor = await this.resolveZendeskUser(c.author_id, userMap);
        const authorEmail = zendeskAuthor?.email?.toLowerCase();

        if (authorEmail) {
          userId = userEmailMap[authorEmail] || null;

          if (!userId) {
            const domain = authorEmail.split("@")[1];
            customerId = customerDomainMap[domain] || null;
          }
        }

        /* -------- CC HANDLING (OPTIMIZED) -------- */

        const recipients = c?.via?.source?.from?.original_recipients || [];

        const ccData: any[] = [];

        for (const recipient of recipients) {
          const email = recipient.toLowerCase();

          if (email.includes("@dcctz.zendesk.com")) continue;

          const userId = userEmailMap[email] || null;

          if (userId) {
            ccData.push({ ticket_id: localTicketId, user_id: userId });
          } else {
            ccData.push({
              ticket_id: localTicketId,
              others_of_ticket_cc: email,
            });
          }
        }

        if (ccData.length) {
          await prisma.cc_of_ticket.createMany({
            data: ccData,
            // skipDuplicates: true,
          });
        }

        /* -------- ATTACHMENTS -------- */

        if (c.attachments?.length) {
          const attachmentLimit = pLimit(1);

          attachmentUrls = await Promise.all(
            c.attachments.map((a: any) =>
              attachmentLimit(async () => {
                await sleep(300);
                const fileResponse = await safeAxios(a.content_url, {
                  responseType: "arraybuffer",
                });

                const buffer = Buffer.from(fileResponse.data);

                const fileName = `ticket-comment-attachments/ZD-${zendeskTicketId}/${Date.now()}-${a.file_name}`;

                return uploadFile(buffer, fileName, a.content_type);
              }),
            ),
          );
        }

        /* -------- SAVE COMMENT -------- */

        const commentCreatedAt = new Date(c.created_at);
        if (userId && c.public && (!firstAgentReplyAt || commentCreatedAt < firstAgentReplyAt)) {
          firstAgentReplyAt = commentCreatedAt;
        }

        await prisma.ticket_comments.create({
          data: {
            ticket_id: localTicketId,
            comment_text: c.html_body || c.body,
            email_body_text: c.plain_body,
            comment_type: c.public ? "public" : "internal",
            is_internal: !c.public,
            email_message_id: c.metadata?.system?.message_id || null,
            created_at: commentCreatedAt,
            user_id: userId,
            customer_id: customerId,
            attachment_urls: attachmentUrls.length
              ? attachmentUrls.join(",")
              : null,
          },
        });
      }
      // for (const c of comments) {
      //   await new Promise((r) => setTimeout(r, 200));
      //   let userId = null;
      //   let customerId = null;
      //   let attachmentUrls: string[] = [];

      //   const zendeskAuthor = userMap[c.author_id];
      //   const authorEmail = zendeskAuthor?.email?.toLowerCase();

      //   if (authorEmail) {
      //     userId = userEmailMap[authorEmail] || null;

      //     if (!userId) {
      //       const domain = authorEmail.split("@")[1];
      //       customerId = customerDomainMap[domain] || null;
      //     }
      //   }

      //   const recipients = c?.via?.source?.from?.original_recipients || [];

      //   for (const recipient of recipients) {
      //     const email = recipient.toLowerCase();

      //     /* skip zendesk system emails if needed */
      //     if (email.includes("@dcctz.zendesk.com")) continue;

      //     const userId = userEmailMap[email] || null;

      //     if (userId) {
      //       const exists = await prisma.cc_of_ticket.findFirst({
      //         where: {
      //           ticket_id: localTicketId,
      //           user_id: userId,
      //         },
      //       });

      //       if (!exists) {
      //         await prisma.cc_of_ticket.create({
      //           data: {
      //             ticket_id: localTicketId,
      //             user_id: userId,
      //           },
      //         });
      //       }
      //     } else {
      //       const exists = await prisma.cc_of_ticket.findFirst({
      //         where: {
      //           ticket_id: localTicketId,
      //           others_of_ticket_cc: email,
      //         },
      //       });

      //       if (!exists) {
      //         await prisma.cc_of_ticket.create({
      //           data: {
      //             ticket_id: localTicketId,
      //             others_of_ticket_cc: email,
      //           },
      //         });
      //       }
      //     }
      //   }
      //   /* -------- ATTACHMENTS -------- */

      //   // if (c.attachments?.length) {
      //   //   attachmentUrls = await Promise.all(
      //   //     c.attachments.map(async (a: any) => {
      //   //       const fileResponse = await axios.get(a.content_url, {
      //   //         responseType: "arraybuffer",
      //   //         auth: AUTH,
      //   //       });

      //   //       const buffer = Buffer.from(fileResponse.data);

      //   //       return uploadToBackblaze(buffer, a.file_name, a.content_type, {
      //   //         folder: `ticket-attachments/ZD-${zendeskTicketId}`,
      //   //         processImage: false,
      //   //       });
      //   //     }),
      //   //   );
      //   // }
      //   if (c.attachments?.length) {
      //     const attachmentLimit = pLimit(2);

      //     attachmentUrls = await Promise.all(
      //       c.attachments.map((a: any) =>
      //         attachmentLimit(async () => {
      //           const fileResponse = await safeAxios(a.content_url, {
      //             responseType: "arraybuffer",
      //           });

      //           const buffer = Buffer.from(fileResponse.data);

      //           const fileName = `ticket-comment-attachments/ZD-${zendeskTicketId}/${Date.now()}-${a.file_name}`;

      //           return uploadFile(buffer, fileName, a.content_type);
      //         }),
      //       ),
      //     );
      //   }
      //   // if (c.attachments?.length) {
      //   //   attachmentUrls = await Promise.all(
      //   //     c.attachments.map(async (a: any) => {
      //   //       const fileResponse = await safeAxios(a.content_url, {
      //   //         responseType: "arraybuffer",
      //   //       });
      //   //       // const fileResponse = await axios.get(a.content_url, {
      //   //       //   responseType: "arraybuffer",
      //   //       //   auth: AUTH,
      //   //       // });

      //   //       const buffer = Buffer.from(fileResponse.data);

      //   //       const fileName = `ticket-comment-attachments/ZD-${zendeskTicketId}/${Date.now()}-${a.file_name}`;

      //   //       return uploadFile(buffer, fileName, a.content_type);
      //   //     }),
      //   //   );
      //   // }

      //   await prisma.ticket_comments.create({
      //     data: {
      //       ticket_id: localTicketId,
      //       comment_text: c.html_body || c.body,
      //       email_body_text: c.plain_body,
      //       comment_type: c.public ? "public" : "internal",
      //       is_internal: !c.public,
      //       email_message_id: c.metadata?.system?.message_id || null,
      //       created_at: new Date(c.created_at),
      //       user_id: userId,
      //       customer_id: customerId,
      //       attachment_urls: attachmentUrls.length
      //         ? attachmentUrls.join(",")
      //         : null,
      //     },
      //   });
      // }

      console.log(`Comments Imported for ticket ${zendeskTicketId}`);
      return firstAgentReplyAt;
    } catch (error: any) {
      console.error(
        `Comment Import Error for ticket ${zendeskTicketId}:`,
        error.message,
      );
      return firstAgentReplyAt;
    }
  }
}
// export class ZendeskTicketImportService {
// static async importTickets() {
//   try {
//     console.log("Starting Zendesk Ticket Import...");

//     const url = `${ZENDESK_DOMAIN}/api/v2/incremental/tickets.json?start_time=0`;

//     const response = await axios.get(url, { auth: AUTH });

//     const tickets = response.data.tickets;

//     const slaPriorities = await prisma.sla_configurations.findMany({
//       where: { is_active: true },
//     });

//     const slaPriorityMap: any = {};

//     slaPriorities.forEach((p) => {
//       slaPriorityMap[p.priority] = p.id;
//     });

//     for (const t of tickets) {
//       const ticketNumber = `ZD-${t.id}`;
//       const email = t?.via?.source?.from?.address;

//       const exists = await prisma.tickets.findUnique({
//         where: { ticket_number: ticketNumber },
//       });

//       if (exists) {
//         console.log(`Ticket already exists ${ticketNumber}`);
//         continue;
//       }

//       const slaPriorityName = zendeskToSLAPriority[t.priority] || "Low";

//       const slaPriorityId = slaPriorityMap[slaPriorityName];

//       const formattedStatus = t.status
//         ? t.status.charAt(0).toUpperCase() + t.status.slice(1)
//         : "Open";
//       const ticket = await prisma.tickets.create({
//         data: {
//           ticket_number: ticketNumber,
//           subject: t.subject || "No Subject",
//           description: t.description || "",
//           email_body_text: t.description || "",
//           priority: slaPriorityId,
//           status: formattedStatus || "Open",
//           source: t.via?.channel || "Email",
//           tags: t.tags?.join(","),
//           created_at: new Date(t.created_at),
//           updated_at: new Date(t.updated_at),
//         },
//       });

//       console.log("Ticket Imported:", ticket.ticket_number);

//       await this.importComments(t.id, ticket.id);
//     }
//     console.log("Excel file created: zendesk_ticket_emails.xlsx");
//   } catch (error: any) {
//     console.error("Ticket Import Error:", error.message);
//   }
// }
/*********** Final Data *******/
// static async importTickets() {
//   try {
//     console.log("Starting Zendesk Ticket Import...");

//     let url = `${ZENDESK_DOMAIN}/api/v2/incremental/tickets.json?start_time=1767100000&include=users`;

//     const slaPriorities = await prisma.sla_configurations.findMany({
//       where: { is_active: true },
//     });

//     const slaPriorityMap: any = {};
//     slaPriorities.forEach((p) => {
//       slaPriorityMap[p.priority] = p.id;
//     });

//     /* -------- LOAD USERS & CUSTOMERS ONCE -------- */

//     const users = await prisma.users.findMany();
//     const customers = await prisma.customers.findMany();

//     const userEmailMap: any = {};
//     users.forEach((u) => {
//       userEmailMap[u.email.toLowerCase()] = u.id;
//     });

//     const customerDomainMap: any = {};
//     customers.forEach((c) => {
//       const domain = c.email?.split("@")[1];
//       if (domain) customerDomainMap[domain] = c.id;
//     });

//     while (url) {
//       // let response;
//       const response = await safeAxios(url);
//       // try {
//       //   response = await axios.get(url, { auth: AUTH });
//       // } catch (err: any) {
//       //   if (err.response?.status === 429) {
//       //     console.log("Rate limit hit, waiting 10 seconds...");
//       //     await new Promise((r) => setTimeout(r, 10000));
//       //     continue;
//       //   }
//       //   throw err;
//       // }
//       const tickets = response.data.tickets;

//       const userMap: any = {};
//       (response.data.users || [])?.forEach((u: any) => {
//         userMap[u.id] = {
//           email: u.email?.toLowerCase(),
//           name: u.name,
//         };
//       });

//       for (const t of tickets) {
//         const ticketNumber = `TCKT-${t.id}`;
//         const email = t?.via?.source?.from?.address?.toLowerCase();
//         const name = t?.via?.source?.from?.name?.toLowerCase();

//         // const exists = await prisma.tickets.findUnique({
//         //   where: { ticket_number: ticketNumber },
//         // });

//         // if (exists) continue;

//         /* -------- CUSTOMER DOMAIN MATCH -------- */

//         let customerId = null;

//         if (email && email.includes("@")) {
//           const domain = email.split("@")[1];
//           customerId = customerDomainMap[domain] || null;
//         }

//         /* -------- ASSIGNEE MATCH -------- */

//         let assigneeId = null;

//         const zendeskAssignee = userMap[t.assignee_id];

//         if (zendeskAssignee?.email) {
//           assigneeId = userEmailMap[zendeskAssignee.email] || null;
//         }

//         const slaPriorityName = zendeskToSLAPriority[t.priority] || "Low";
//         const slaPriorityId = slaPriorityMap[slaPriorityName];

//         const formattedStatus = t.status
//           ? t.status.charAt(0).toUpperCase() + t.status.slice(1)
//           : "Open";

//         const ticket = await prisma.tickets.create({
//           data: {
//             ticket_number: ticketNumber,
//             subject: t.subject || "No Subject",
//             zendesk_ticket_id: t.id,
//             description: t.description || "",
//             email_body_text: t.description || "",
//             priority: slaPriorityId,
//             status: formattedStatus,
//             source: t.via?.channel || "Email",
//             tags: t.tags?.join(","),
//             customer_id: customerId,
//             assigned_agent_id: assigneeId,
//             created_at: new Date(t.created_at),
//             updated_at: new Date(t.updated_at),
//             customer_email: email,
//             customer_name: name,
//           },
//         });

//         await prisma.tickets.update({
//           where: {
//             id: ticket.id,
//           },
//           data: {
//             ticket_number: generateTicketNumber(ticket.id),
//           },
//         });

//         console.log("Ticket Imported:", ticket.ticket_number);

//         // await this.importComments(
//         //   t.id,
//         //   ticket.id,
//         //   userMap,
//         //   customerDomainMap,
//         //   userEmailMap,
//         // );
//         await limit(() =>
//           this.importComments(
//             t.id,
//             ticket.id,
//             userMap,
//             customerDomainMap,
//             userEmailMap,
//           ),
//         );
//       }

//       url = response.data.next_page;
//     }

//     console.log("Zendesk Ticket Import Completed");
//   } catch (error: any) {
//     console.error("Ticket Import Error:", error.message);
//   }
// }
// static async importTickets() {
//   try {
//     console.log("Starting Zendesk Ticket Import...");

//     let url = `${ZENDESK_DOMAIN}/api/v2/incremental/tickets.json?start_time=1767100000&include=users`;

//     const slaPriorities = await prisma.sla_configurations.findMany({
//       where: { is_active: true },
//     });

//     const slaPriorityMap: any = {};
//     slaPriorities.forEach((p) => {
//       slaPriorityMap[p.priority] = p.id;
//     });

//     while (url) {
//       const response = await axios.get(url, { auth: AUTH });

//       const tickets = response.data.tickets;

//       const userMap: any = {};
//       response.data.users?.forEach((u: any) => {
//         userMap[u.id] = {
//           email: u.email?.toLowerCase(),
//           name: u.name,
//         };
//       });
//       console.log("User Data : ", userMap);
//       for (const t of tickets) {
//         const ticketNumber = `ZD-${t.id}`;
//         const email = t?.via?.source?.from?.address?.toLowerCase();
//         const name = t?.via?.source?.from?.name?.toLowerCase();

//         const exists = await prisma.tickets.findUnique({
//           where: { ticket_number: ticketNumber },
//         });

//         if (exists) {
//           console.log(`Ticket already exists ${ticketNumber}`);
//           continue;
//         }

//         /* -------- GET CUSTOMER BY EMAIL -------- */
//         let customerId = null;

//         // fallback to domain match
//         const domain = email?.split("@")[1];

//         const domainCustomer = await prisma.customers.findFirst({
//           where: {
//             email: {
//               contains: domain,
//             },
//           },
//         });

//         if (domainCustomer) {
//           customerId = domainCustomer.id;
//         }

//         //  GET ASSIGNED TICKET ID
//         let assigneeId = null;

//         const zendeskAssignee = userMap[t.assignee_id];

//         if (zendeskAssignee?.email) {
//           const user = await prisma.users.findFirst({
//             where: {
//               email: zendeskAssignee?.email,
//             },
//           });

//           if (user) {
//             assigneeId = user.id;
//           }
//         }

//         const slaPriorityName = zendeskToSLAPriority[t.priority] || "Low";
//         const slaPriorityId = slaPriorityMap[slaPriorityName];

//         const formattedStatus = t.status
//           ? t.status.charAt(0).toUpperCase() + t.status.slice(1)
//           : "Open";

//         const ticket = await prisma.tickets.create({
//           data: {
//             ticket_number: ticketNumber,
//             subject: t.subject || "No Subject",
//             description: t.description || "",
//             email_body_text: t.description || "",
//             priority: slaPriorityId,
//             status: formattedStatus,
//             source: t.via?.channel || "Email",
//             tags: t.tags?.join(","),
//             customer_id: customerId,
//             assigned_agent_id: assigneeId,
//             created_at: new Date(t.created_at),
//             updated_at: new Date(t.updated_at),
//             customer_email: email,
//             customer_name: name,
//           },
//         });

//         console.log("Ticket Imported:", ticket.ticket_number);

//         // await this.importComments(t.id, 0, userMap);
//         await this.importComments(t.id, ticket.id, userMap);
//       }

//       /* -------- PAGINATION UNTIL TODAY -------- */
//       url = response.data.next_page;
//     }

//     console.log("Zendesk Ticket Import Completed");
//   } catch (error: any) {
//     console.error("Ticket Import Error:", error.message);
//   }
// }
// static async importTickets() {
//   try {
//     console.log("Starting Zendesk Ticket Import...");

//     let url = `${ZENDESK_DOMAIN}/api/v2/incremental/tickets.json?start_time=0`;

//     const slaPriorities = await prisma.sla_configurations.findMany({
//       where: { is_active: true },
//     });

//     const slaPriorityMap: any = {};
//     slaPriorities.forEach((p) => {
//       slaPriorityMap[p.priority] = p.id;
//     });

//     while (url) {
//       const response = await axios.get(url, { auth: AUTH });

//       const tickets = response.data.tickets;

//       for (const t of tickets) {
//         const ticketNumber = `ZD-${t.id}`;
//         const email = t?.via?.source?.from?.address?.toLowerCase();
//         const name = t?.via?.source?.from?.name?.toLowerCase();

//         const exists = await prisma.tickets.findUnique({
//           where: { ticket_number: ticketNumber },
//         });

//         if (exists) {
//           console.log(`Ticket already exists ${ticketNumber}`);
//           continue;
//         }

//         /* -------- GET CUSTOMER BY EMAIL -------- */
//         let customerId = null;

//         if (email) {
//           const customer = await prisma.customers.findFirst({
//             where: {
//               email: {
//                 equals: email,
//               },
//             },
//           });

//           if (customer) {
//             customerId = customer.id;
//           }
//         }

//         const slaPriorityName = zendeskToSLAPriority[t.priority] || "Low";
//         const slaPriorityId = slaPriorityMap[slaPriorityName];

//         const formattedStatus = t.status
//           ? t.status.charAt(0).toUpperCase() + t.status.slice(1)
//           : "Open";

//         const ticket = await prisma.tickets.create({
//           data: {
//             ticket_number: ticketNumber,
//             subject: t.subject || "No Subject",
//             description: t.description || "",
//             email_body_text: t.description || "",
//             priority: slaPriorityId,
//             status: formattedStatus,
//             source: t.via?.channel || "Email",
//             tags: t.tags?.join(","),
//             customer_id: customerId,
//             created_at: new Date(t.created_at),
//             updated_at: new Date(t.updated_at),
//             customer_email: email,
//             customer_name: name,
//           },
//         });

//         console.log("Ticket Imported:", ticket.ticket_number);

//         await this.importComments(t.id, ticket.id);
//       }

//       /* -------- PAGINATION UNTIL TODAY -------- */
//       url = response.data.next_page;
//     }

//     console.log("Zendesk Ticket Import Completed");
//   } catch (error: any) {
//     console.error("Ticket Import Error:", error.message);
//   }
// }
/************   Final for Excel print  ************/
// static async importTickets() {
//   try {
//     console.log("Starting Zendesk Ticket Import...");

//     let url = `${ZENDESK_DOMAIN}/api/v2/incremental/tickets.json?start_time=0000000000`;

//     const emails: any[] = [];
//     const uniqueEmails = new Set();

//     const sleep = (ms: number) =>
//       new Promise((resolve) => setTimeout(resolve, ms));

//     while (url) {
//       let response: any;

//       try {
//         response = await axios.get(url, { auth: AUTH });
//       } catch (err: any) {
//         if (err.response?.status === 429) {
//           console.log("Rate limit hit. Waiting 10 seconds...");
//           await sleep(10000);
//           continue; // retry same URL
//         } else {
//           throw err;
//         }
//       }

//       const tickets = response?.data?.tickets || [];

//       console.log(`Fetched ${tickets.length} tickets`);

//       for (const t of tickets) {
//         const email = t?.via?.source?.from?.address?.toLowerCase();
//         const name = t?.via?.source?.from?.name;

//         if (!email) continue;

//         // skip doubleclick domain
//         if (email.endsWith("@doubleclick.co.tz")) continue;

//         if (!uniqueEmails.has(email)) {
//           uniqueEmails.add(email);

//           emails.push({
//             ticket_id: t.id,
//             name,
//             email,
//           });
//         }
//       }

//       if (response.data.end_of_stream) {
//         console.log("All tickets fetched");
//         break;
//       }

//       url = response.data.next_page;

//       // prevent rate limit
//       await sleep(1500);
//     }

//     console.log(`Total unique emails collected: ${emails.length}`);

//     // Create Excel
//     const workbook = new ExcelJS.Workbook();
//     const worksheet = workbook.addWorksheet("Ticket Emails");

//     worksheet.columns = [
//       { header: "Ticket ID", key: "ticket_id", width: 20 },
//       { header: "Name", key: "name", width: 40 },
//       { header: "Email Address", key: "email", width: 50 },
//     ];

//     worksheet.addRows(emails);

//     const buffer = await workbook.xlsx.writeBuffer();

//     console.log("Excel file generated successfully");

//     return buffer;
//   } catch (error: any) {
//     console.error("Ticket Import Error:", error.message);
//   }
// }
// static async importTickets() {
//   try {
//     console.log("Starting Zendesk Ticket Import...");

//     let url = `${ZENDESK_DOMAIN}/api/v2/incremental/tickets.json?start_time=0000000000`;

//     const emails: any[] = [];

//     while (url) {
//       const response = await axios.get(url, { auth: AUTH });

//       const tickets = response.data.tickets;

//       console.log(`Fetched ${tickets.length} tickets`);

//       for (const t of tickets) {
//         const email = t?.via?.source?.from?.address;
//         const name = t?.via?.source?.from?.name;
//         if (t.status === "closed" || t.status === "deleted") {
//           continue;
//         }
//         if (email) {
//           emails.push({
//             ticket_id: t.id,
//             name: name,
//             email: email,
//           });
//         }
//       }

//       // Stop if no more data
//       if (response.data.end_of_stream) {
//         console.log("All tickets fetched");
//         break;
//       }

//       // Move to next page
//       url = response.data.next_page;
//     }

//     // Create Excel
//     const workbook = new ExcelJS.Workbook();
//     const worksheet = workbook.addWorksheet("Ticket Emails");

//     worksheet.columns = [
//       { header: "Ticket ID", key: "ticket_id", width: 20 },
//       { header: "Name", key: "name", width: 40 },
//       { header: "Email Address", key: "email", width: 50 },
//     ];

//     emails.forEach((e) => worksheet.addRow(e));

//     const buffer = await workbook.xlsx.writeBuffer();

//     console.log(`Total emails exported: ${emails.length}`);

//     return buffer;
//   } catch (error: any) {
//     console.error("Ticket Import Error:", error.message);
//   }
// }
// static async importComments(
//   zendeskTicketId: number,
//   localTicketId: number,
//   userMap: any,
//   customerDomainMap: any,
//   userEmailMap: any,
// ) {
//   try {
//     const url = `${ZENDESK_DOMAIN}/api/v2/tickets/${zendeskTicketId}/comments.json`;

//     // const response = await axios.get(url, { auth: AUTH });
//     const response = await safeAxios(url);

//     const comments = response.data.comments;
//     for (const c of comments) {
//       await new Promise((r) => setTimeout(r, 400));

//       // ✅ prevent duplicate comments
//       const existsComment = await prisma.ticket_comments.findFirst({
//         where: {
//           email_message_id: c.metadata?.system?.message_id,
//         },
//       });

//       if (existsComment) continue;

//       let userId = null;
//       let customerId = null;
//       let attachmentUrls: string[] = [];

//       const zendeskAuthor = userMap[c.author_id];
//       const authorEmail = zendeskAuthor?.email?.toLowerCase();

//       if (authorEmail) {
//         userId = userEmailMap[authorEmail] || null;

//         if (!userId) {
//           const domain = authorEmail.split("@")[1];
//           customerId = customerDomainMap[domain] || null;
//         }
//       }

//       /* -------- CC HANDLING (OPTIMIZED) -------- */

//       const recipients = c?.via?.source?.from?.original_recipients || [];

//       const ccData: any[] = [];

//       for (const recipient of recipients) {
//         const email = recipient.toLowerCase();

//         if (email.includes("@dcctz.zendesk.com")) continue;

//         const userId = userEmailMap[email] || null;

//         if (userId) {
//           ccData.push({ ticket_id: localTicketId, user_id: userId });
//         } else {
//           ccData.push({
//             ticket_id: localTicketId,
//             others_of_ticket_cc: email,
//           });
//         }
//       }

//       if (ccData.length) {
//         await prisma.cc_of_ticket.createMany({
//           data: ccData,
//           // skipDuplicates: true,
//         });
//       }

//       /* -------- ATTACHMENTS -------- */

//       if (c.attachments?.length) {
//         const attachmentLimit = pLimit(2);

//         attachmentUrls = await Promise.all(
//           c.attachments.map((a: any) =>
//             attachmentLimit(async () => {
//               const fileResponse = await safeAxios(a.content_url, {
//                 responseType: "arraybuffer",
//               });

//               const buffer = Buffer.from(fileResponse.data);

//               const fileName = `ticket-comment-attachments/ZD-${zendeskTicketId}/${Date.now()}-${a.file_name}`;

//               return uploadFile(buffer, fileName, a.content_type);
//             }),
//           ),
//         );
//       }

//       /* -------- SAVE COMMENT -------- */

//       await prisma.ticket_comments.create({
//         data: {
//           ticket_id: localTicketId,
//           comment_text: c.html_body || c.body,
//           email_body_text: c.plain_body,
//           comment_type: c.public ? "public" : "internal",
//           is_internal: !c.public,
//           email_message_id: c.metadata?.system?.message_id || null,
//           created_at: new Date(c.created_at),
//           user_id: userId,
//           customer_id: customerId,
//           attachment_urls: attachmentUrls.length
//             ? attachmentUrls.join(",")
//             : null,
//         },
//       });
//     }
//     // for (const c of comments) {
//     //   await new Promise((r) => setTimeout(r, 200));
//     //   let userId = null;
//     //   let customerId = null;
//     //   let attachmentUrls: string[] = [];

//     //   const zendeskAuthor = userMap[c.author_id];
//     //   const authorEmail = zendeskAuthor?.email?.toLowerCase();

//     //   if (authorEmail) {
//     //     userId = userEmailMap[authorEmail] || null;

//     //     if (!userId) {
//     //       const domain = authorEmail.split("@")[1];
//     //       customerId = customerDomainMap[domain] || null;
//     //     }
//     //   }

//     //   const recipients = c?.via?.source?.from?.original_recipients || [];

//     //   for (const recipient of recipients) {
//     //     const email = recipient.toLowerCase();

//     //     /* skip zendesk system emails if needed */
//     //     if (email.includes("@dcctz.zendesk.com")) continue;

//     //     const userId = userEmailMap[email] || null;

//     //     if (userId) {
//     //       const exists = await prisma.cc_of_ticket.findFirst({
//     //         where: {
//     //           ticket_id: localTicketId,
//     //           user_id: userId,
//     //         },
//     //       });

//     //       if (!exists) {
//     //         await prisma.cc_of_ticket.create({
//     //           data: {
//     //             ticket_id: localTicketId,
//     //             user_id: userId,
//     //           },
//     //         });
//     //       }
//     //     } else {
//     //       const exists = await prisma.cc_of_ticket.findFirst({
//     //         where: {
//     //           ticket_id: localTicketId,
//     //           others_of_ticket_cc: email,
//     //         },
//     //       });

//     //       if (!exists) {
//     //         await prisma.cc_of_ticket.create({
//     //           data: {
//     //             ticket_id: localTicketId,
//     //             others_of_ticket_cc: email,
//     //           },
//     //         });
//     //       }
//     //     }
//     //   }
//     //   /* -------- ATTACHMENTS -------- */

//     //   // if (c.attachments?.length) {
//     //   //   attachmentUrls = await Promise.all(
//     //   //     c.attachments.map(async (a: any) => {
//     //   //       const fileResponse = await axios.get(a.content_url, {
//     //   //         responseType: "arraybuffer",
//     //   //         auth: AUTH,
//     //   //       });

//     //   //       const buffer = Buffer.from(fileResponse.data);

//     //   //       return uploadToBackblaze(buffer, a.file_name, a.content_type, {
//     //   //         folder: `ticket-attachments/ZD-${zendeskTicketId}`,
//     //   //         processImage: false,
//     //   //       });
//     //   //     }),
//     //   //   );
//     //   // }
//     //   if (c.attachments?.length) {
//     //     const attachmentLimit = pLimit(2);

//     //     attachmentUrls = await Promise.all(
//     //       c.attachments.map((a: any) =>
//     //         attachmentLimit(async () => {
//     //           const fileResponse = await safeAxios(a.content_url, {
//     //             responseType: "arraybuffer",
//     //           });

//     //           const buffer = Buffer.from(fileResponse.data);

//     //           const fileName = `ticket-comment-attachments/ZD-${zendeskTicketId}/${Date.now()}-${a.file_name}`;

//     //           return uploadFile(buffer, fileName, a.content_type);
//     //         }),
//     //       ),
//     //     );
//     //   }
//     //   // if (c.attachments?.length) {
//     //   //   attachmentUrls = await Promise.all(
//     //   //     c.attachments.map(async (a: any) => {
//     //   //       const fileResponse = await safeAxios(a.content_url, {
//     //   //         responseType: "arraybuffer",
//     //   //       });
//     //   //       // const fileResponse = await axios.get(a.content_url, {
//     //   //       //   responseType: "arraybuffer",
//     //   //       //   auth: AUTH,
//     //   //       // });

//     //   //       const buffer = Buffer.from(fileResponse.data);

//     //   //       const fileName = `ticket-comment-attachments/ZD-${zendeskTicketId}/${Date.now()}-${a.file_name}`;

//     //   //       return uploadFile(buffer, fileName, a.content_type);
//     //   //     }),
//     //   //   );
//     //   // }

//     //   await prisma.ticket_comments.create({
//     //     data: {
//     //       ticket_id: localTicketId,
//     //       comment_text: c.html_body || c.body,
//     //       email_body_text: c.plain_body,
//     //       comment_type: c.public ? "public" : "internal",
//     //       is_internal: !c.public,
//     //       email_message_id: c.metadata?.system?.message_id || null,
//     //       created_at: new Date(c.created_at),
//     //       user_id: userId,
//     //       customer_id: customerId,
//     //       attachment_urls: attachmentUrls.length
//     //         ? attachmentUrls.join(",")
//     //         : null,
//     //     },
//     //   });
//     // }

//     console.log(`Comments Imported for ticket ${zendeskTicketId}`);
//   } catch (error: any) {
//     console.error(
//       `Comment Import Error for ticket ${zendeskTicketId}:`,
//       error.message,
//     );
//   }
// }
// static async importComments(
//   zendeskTicketId: number,
//   localTicketId: number,
//   userMap: any,
// ) {
//   try {
//     const url = `${ZENDESK_DOMAIN}/api/v2/tickets/${zendeskTicketId}/comments.json`;

//     const response = await axios.get(url, { auth: AUTH });

//     const comments = response.data.comments;

//     for (const c of comments) {
//       let userId = null;
//       let customerId = null;
//       let attachmentUrls: string[] = [];

//       /* ---------------- AUTHOR RESOLUTION ---------------- */

//       const zendeskAuthor = userMap[c.author_id];
//       const authorEmail = zendeskAuthor?.email?.toLowerCase();

//       if (authorEmail) {
//         const user = await prisma.users.findFirst({
//           where: { email: authorEmail },
//         });

//         if (user) {
//           userId = user.id;
//         } else {
//           const domain = authorEmail.split("@")[1];

//           const customer = await prisma.customers.findFirst({
//             where: {
//               email: {
//                 contains: domain,
//               },
//             },
//           });

//           if (customer) {
//             customerId = customer.id;
//           }
//         }
//       }

//       /* ---------------- ATTACHMENT HANDLING ---------------- */

//       if (c.attachments && c.attachments.length > 0) {
//         // for (const a of c.attachments) {
//         //   try {
//         //     const fileResponse = await axios.get(a.content_url, {
//         //       responseType: "arraybuffer",
//         //       auth: AUTH, // Zendesk requires auth
//         //     });

//         //     const buffer = Buffer.from(fileResponse.data);

//         //     const uploadedUrl = await uploadToBackblaze(
//         //       buffer,
//         //       a.file_name,
//         //       a.content_type,
//         //       {
//         //         folder: `ticket-attachments/ZD-${zendeskTicketId}`,
//         //         processImage: false,
//         //       },
//         //     );

//         //     attachmentUrls.push(uploadedUrl);
//         //   } catch (err) {
//         //     console.error(`Attachment upload failed for ${a.file_name}`, err);
//         //   }
//         // }
//         attachmentUrls = await Promise.all(
//           c.attachments.map(async (a: any) => {
//             const fileResponse = await axios.get(a.content_url, {
//               responseType: "arraybuffer",
//               auth: AUTH,
//             });

//             const buffer = Buffer.from(fileResponse.data);

//             return uploadToBackblaze(buffer, a.file_name, a.content_type, {
//               folder: `ticket-attachments/ZD-${zendeskTicketId}`,
//               processImage: false,
//             });
//           }),
//         );
//       }
//       console.log("Comments : ", attachmentUrls, userId, customerId);
//       /* ---------------- SAVE COMMENT ---------------- */

//       await prisma.ticket_comments.create({
//         data: {
//           ticket_id: localTicketId,
//           comment_text: c.html_body || c.body,
//           email_body_text: c.plain_body,
//           comment_type: c.public ? "public" : "internal",
//           is_internal: !c.public,
//           email_message_id: c.metadata?.system?.message_id || null,
//           created_at: new Date(c.created_at),

//           user_id: userId,
//           customer_id: customerId,

//           attachment_urls:
//             attachmentUrls.length > 0 ? attachmentUrls.join(",") : null,
//         },
//       });
//     }

//     console.log(`Comments Imported for ticket ${zendeskTicketId}`);
//   } catch (error: any) {
//     console.error(
//       `Comment Import Error for ticket ${zendeskTicketId}:`,
//       error.message,
//     );
//   }
// }
// static async importComments(
//   zendeskTicketId: number,
//   localTicketId: number,
//   userMap: any[],
// ) {
//   try {
//     const url = `${ZENDESK_DOMAIN}/api/v2/tickets/${zendeskTicketId}/comments.json`;

//     const response = await axios.get(url, { auth: AUTH });

//     const comments = response.data.comments;

//     for (const c of comments) {
//       await prisma.ticket_comments.create({
//         data: {
//           ticket_id: localTicketId,
//           comment_text: c.html_body || c.body,
//           email_body_text: c.plain_body,
//           comment_type: c.public ? "public" : "internal",
//           is_internal: !c.public,
//           email_message_id: c.metadata?.system?.message_id || null,
//           created_at: new Date(c.created_at),
//         },
//       });
//     }

//     console.log(`Comments Imported for ticket ${zendeskTicketId}`);
//   } catch (error: any) {
//     console.error(
//       `Comment Import Error for ticket ${zendeskTicketId}:`,
//       error.message,
//     );
//   }
// }
// }
