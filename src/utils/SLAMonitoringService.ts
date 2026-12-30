// services/BusinessHoursAwareSLAMonitoringService.ts
// services/BusinessHoursAwareSLAMonitoringService.ts
import cron from "node-cron";
import { PrismaClient } from "@prisma/client";
import { BusinessHoursSLACalculator } from "./BussinessHoursSLACalculation";
import { title } from "process";
import emailService from "types/sendEmailComment";
import { ZendeskTicketImportService } from "./ZendeskTicketImportService";
import groupNotificationService from "../v1/services/groupNotification.service";

const prisma = new PrismaClient();

export class BusinessHoursAwareSLAMonitoringService {
  // Prevent duplicate notifications per SLA event
  private static sentNotifications = new Set<string>();
  private static started = false;
  private static runningAll = false;
  private static runningBusiness = false;
  private static runningCritical = false;

  // 1. Start monitoring
  static startMonitoring() {
    if (this.started) return;
    this.started = true;

    // All tickets every 5 minutes
    cron.schedule("*/5 * * * *", async () => {
      if (this.runningAll) return;
      this.runningAll = true;
      try {
        await this.monitorAllActiveTickets();
      } catch (err) {
        console.error("❌ monitorAllActiveTickets failed:", err);
      } finally {
        this.runningAll = false;
      }
    });

    // Business‐hours only every 2 minutes
    cron.schedule("*/2 * * * *", async () => {
      if (this.runningBusiness) return;
      this.runningBusiness = true;
      try {
        if (await this.isCurrentlyBusinessHours()) {
          await this.monitorBusinessHoursSLAs();
        }
      } catch (err) {
        console.error("❌ monitorBusinessHoursSLAs failed:", err);
      } finally {
        this.runningBusiness = false;
      }
    });

    // Critical tickets every minute in business hours (or 24/7 if configured)
    cron.schedule("* * * * *", async () => {
      if (this.runningCritical) return;
      this.runningCritical = true;
      try {
        await this.monitorCriticalTickets();
      } catch (err) {
        console.error("❌ monitorCriticalTickets failed:", err);
      } finally {
        this.runningCritical = false;
      }
    });

    // Prevent unbounded growth of in-memory notification dedup set
    cron.schedule("0 * * * *", () => {
      if (this.sentNotifications.size > 10000) {
        this.sentNotifications.clear();
      }
    });
  }

  // 2. Check business hours
  static async isCurrentlyBusinessHours(): Promise<boolean> {
    const now = new Date();
    const configs = await prisma.sla_configurations.findMany({
      where: { business_hours_only: true, is_active: true },
      select: {
        business_start_time: true,
        business_end_time: true,
        include_weekends: true,
      },
    });
    return configs.some((cfg: any) =>
      BusinessHoursSLACalculator.isWithinBusinessHours(now, {
        business_start_time: cfg.business_start_time!,
        business_end_time: cfg.business_end_time!,
        include_weekends: cfg.include_weekends!,
      }),
    );
  }

  // 3. Monitor business‐hours SLAs
  static async monitorBusinessHoursSLAs() {
    const tickets = await prisma.tickets.findMany({
      where: {
        is_deleted: false,
        status: { notIn: ["Closed", "Resolved"] },
        sla_status: { notIn: ["Breached", "Met"] },
        sla_priority: { business_hours_only: true, is_active: true },
      },
      include: {
        ticket_sla_history: { where: { status: "Pending" } },
        sla_priority: true,
        agents_user: {
          select: {
            email: true,
            is_active: true,
            manager: true,
            first_name: true,
            last_name: true,
          },
        },
      },
    });
    for (const t of tickets) await this.checkTicketSLAStatus(t);
  }

  // 4. Monitor all active tickets
  static async monitorAllActiveTickets() {
    const tickets = await prisma.tickets.findMany({
      where: {
        is_deleted: false,
        status: { notIn: ["Closed", "Resolved"] },
        sla_status: { notIn: ["Breached", "Met"] },
      },
      include: {
        ticket_sla_history: { where: { status: "Pending" } },
        sla_priority: true,
        agents_user: {
          select: {
            email: true,
            is_active: true,
            manager: true,
            first_name: true,
            last_name: true,
          },
        },
      },
    });
    for (const t of tickets) await this.checkTicketSLAStatus(t);
  }

  // 5. Monitor critical tickets (dynamically resolved via sla_configurations.priority)
  static async monitorCriticalTickets() {
    const tickets = await prisma.tickets.findMany({
      where: {
        is_deleted: false,
        status: { notIn: ["Closed", "Resolved"] },
        sla_status: { notIn: ["Breached", "Met", "Paused"] },
        sla_priority: {
          priority: "Critical",
          is_active: true,
        },
      },
      include: {
        ticket_sla_history: { where: { status: "Pending" } },
        sla_priority: true,
        agents_user: {
          select: {
            email: true,
            is_active: true,
            manager: true,
            first_name: true,
            last_name: true,
          },
        },
      },
    });
    for (const t of tickets) await this.checkTicketSLAStatus(t, true);
  }

  // 6. Business‐hours check wrapper
  static async checkBusinessHoursSLAStatus(ticket: any) {
    const now = new Date();
    const pr = ticket.sla_priority;
    if (
      pr.business_hours_only &&
      !BusinessHoursSLACalculator.isWithinBusinessHours(now, {
        business_start_time: pr.business_start_time!,
        business_end_time: pr.business_end_time!,
        include_weekends: pr.include_weekends!,
      })
    ) {
      return;
    }
    await this.checkTicketSLAStatus(ticket);
  }

  // 7. Main SLA check
  static async checkTicketSLAStatus(ticket: any, isCritical = false) {
    if (ticket.sla_status === "Paused" || !ticket.sla_priority) {
      return;
    }
    const now = new Date();
    const pr = ticket.sla_priority;
    const bhConfig = {
      business_start_time: pr.business_start_time || "09:00:00",
      business_end_time: pr.business_end_time || "17:00:00",
      include_weekends: pr.include_weekends ?? false,
    };

    if (
      pr.business_hours_only &&
      !BusinessHoursSLACalculator.isWithinBusinessHours(now, bhConfig)
    ) {
      return;
    }

    for (const sla of ticket.ticket_sla_history) {
      const delta = sla.target_time.getTime() - now.getTime();
      const breachKey = `${ticket.id}-${sla.sla_type}-Breached`;
      const warningKey = `${ticket.id}-${sla.sla_type}-Warning`;

      // Breach
      if (delta <= 0 && sla.status === "Pending") {
        // Atomically claim the Pending SLA row so concurrent cron runs don't duplicate alerts
        const claimed = await prisma.sla_history.updateMany({
          where: { id: sla.id, status: "Pending" },
          data: {
            status: "Breached",
            time_to_breach: Math.floor(Math.abs(delta) / 60000),
            actual_time: now,
          },
        });
        if (claimed.count === 0) {
          continue;
        }
        // Update ticket
        await prisma.tickets.update({
          where: { id: ticket.id },
          data: { sla_status: "Breached" },
        });
        if (!this.sentNotifications.has(breachKey)) {
          this.sentNotifications.add(breachKey);
          const hasAssignedUser = Boolean(
            ticket.assigned_agent_id &&
              ticket?.agents_user?.email &&
              ticket?.agents_user?.is_active !== false,
          );
          const agentName = hasAssignedUser
            ? `${ticket.agents_user.first_name || ""} ${ticket.agents_user.last_name || ""}`.trim() ||
              ticket.agents_user.email
            : "Unassigned";

          // Add system comment
          const breachComment = await prisma.ticket_comments.create({
            data: {
              ticket_id: ticket.id,
              user_id: null,
              comment_text: ` ${sla.sla_type.toUpperCase()} SLA breached.`,
              comment_type: "System",
              is_internal: true,
            },
          });
          await this.sendNotification({
            ticket_id: ticket.id,
            userId: hasAssignedUser ? ticket.assigned_agent_id : null,
            title: `SLA Breached for ticket ${ticket.ticket_number}`,
            message: `The ${sla.sla_type} SLA has been breached.`,
            type: "sla_warning",
          });
          if (hasAssignedUser && ticket?.agents_user?.manager?.id) {
            await this.sendNotification({
              ticket_id: ticket.id,
              userId: ticket.agents_user.manager.id,
              title: `SLA Breached for ticket ${ticket.ticket_number} by Agent ${agentName}`,
              message: `The ${sla.sla_type} SLA has been breached. Immediate review and corrective action may be required.`,
              type: "sla_warning",
            });
          }

          try {
            let additionalRecipients: string[] = [];
            let ticketForEmail = ticket;

            if (hasAssignedUser) {
              additionalRecipients =
                ticket?.agents_user?.manager?.email &&
                ticket?.agents_user?.manager?.is_active !== false
                  ? [ticket.agents_user.manager.email]
                  : [];
            } else {
              const supportHeadUsers =
                await this.getActiveUsersByRole("support head");
              const fallbackUsers =
                supportHeadUsers.length > 0
                  ? supportHeadUsers
                  : await this.getActiveUsersByRole("admin");
              additionalRecipients = fallbackUsers
                .map((u) => u.email)
                .filter((email): email is string => Boolean(email));
              ticketForEmail = { ...ticket, agents_user: null };
            }

            if (hasAssignedUser || additionalRecipients.length > 0) {
              const alertCommentText = hasAssignedUser
                ? `SLA Breach Alert: Ticket ${ticket.ticket_number} (${sla.sla_type}) missed by Agent ${agentName}.`
                : `SLA Breach Alert: Ticket ${ticket.ticket_number} (${sla.sla_type}) has breached SLA and is currently Unassigned.`;

              await emailService.sendCommentEmailToCustomer(
                ticketForEmail,
                {
                  ...breachComment,
                  comment_text: alertCommentText,
                  mailInternal: true,
                },
                additionalRecipients,
              );
            } else {
              console.warn(
                `⚠️ No assigned user or active admin email found for SLA breach on ticket ${ticket.ticket_number}`,
              );
            }
          } catch (emailErr) {
            console.error("❌ Failed to send SLA breach email:", emailErr);
          }

          void groupNotificationService.notifyGroupByPurpose("sla_breached", {
            ticket: { ...ticket, sla_status: "Breached" },
            actionSummary: `SLA Breached on Ticket #${ticket.ticket_number} (${sla.sla_type} SLA). Assigned Agent: ${agentName}.`,
            extraFields: [
              { label: "SLA Type", value: sla.sla_type },
              {
                label: "Overdue By",
                value: `${Math.max(0, Math.floor(Math.abs(delta) / 60000))} minute(s)`,
              },
            ],
          });
        }
      }
      // Due‐soon alert
      else if (delta > 0 && sla.status === "Pending" && !isCritical) {
        const threshold = pr.business_hours_only
          ? sla.sla_type === "Response"
            ? 60 * 60 * 1000
            : 2 * 60 * 60 * 1000
          : pr.priority === "Critical"
            ? 30 * 60 * 1000
            : pr.priority === "High"
              ? 60 * 60 * 1000
              : 120 * 60 * 1000;

        if (delta <= threshold && !this.sentNotifications.has(warningKey)) {
          this.sentNotifications.add(warningKey);
          const minutesLeft = Math.ceil(delta / 60000);

          // Add system comment
          await prisma.ticket_comments.create({
            data: {
              ticket_id: ticket.id,
              user_id: null,
              comment_text: `⚠️ ${sla.sla_type.toUpperCase()} SLA due in ${minutesLeft} minutes`,
              comment_type: "System",
              is_internal: true,
            },
          });

          this.sendNotification({
            ticket_id: ticket.id,
            userId: ticket.assigned_agent_id,
            title: `SLA Warning - ${ticket.ticket_number}`,
            message: `The ${sla.sla_type} SLA is due in ${minutesLeft} minutes.`,
            type: "sla_warning",
          });

          void groupNotificationService.notifyGroupByPurpose("sla_warning", {
            ticket,
            actionSummary: `SLA Warning: Ticket #${ticket.ticket_number} (${sla.sla_type} SLA) is due in ${minutesLeft} minute(s).`,
            extraFields: [
              { label: "SLA Type", value: sla.sla_type },
              { label: "Time Remaining", value: `${minutesLeft} minute(s)` },
            ],
          });
        }
      }
    }
  }

  // 8. Send SLA notifications (fixed) - COMPLETELY FIXED
  static async sendSLANotifications(notifications: any[]) {
    for (const notification of notifications) {
      try {
        // **FIX: Only handle breach notifications**
        if (notification.newlyBreached.length > 0) {
          const urgency = "Critical";
          const breachDetails = notification.newlyBreached
            .map((b: any) => {
              const timeSpentText = b.businessHoursOnly
                ? `actual business hours: ${b.actualTimeSpent}h`
                : `overdue by ${b.overdue} minutes`;
              return `${b.slaType.toUpperCase()} SLA breached (${timeSpentText})`;
            })
            .join(", ");

          let commentText = `🚨 SLA BREACH DETECTED: ${breachDetails}`;

          if (notification.businessHoursOnly) {
            commentText += ` [Business hours: ${notification.businessConfig.business_start_time}-${notification.businessConfig.business_end_time}]`;
          }

          // **FIX: Always create comment for breach - remove duplicate check that was preventing comments**
          try {
            await prisma.ticket_comments.create({
              data: {
                ticket_id: notification.ticketId,
                user_id: null,
                comment_text: commentText,
                comment_type: "System",
                is_internal: true,
              },
            });

            console.log(
              `💬 Created breach comment for ticket ${notification.ticketNumber}`,
            );
          } catch (commentError) {
            console.error(
              `❌ Error creating breach comment for ticket ${notification.ticketId}:`,
              commentError,
            );
          }

          // Send email notifications
          const recipients = [];
          if (notification.agentEmail) recipients.push(notification.agentEmail);
          if (recipients?.length > 0) {
            for (const email of recipients) {
              try {
                await this.sendEmailNotification({
                  to: email,
                  subject: `🚨 URGENT SLA BREACH - Ticket ${notification.ticketNumber}`,
                  message: commentText,
                  priority: notification.priority,
                  urgency,
                  businessHoursOnly: notification.businessHoursOnly,
                });
              } catch (emailError) {
                console.error(
                  `❌ Error sending email notification:`,
                  emailError,
                );
              }
            }
          }

          console.log(
            `📧 Sent ${urgency} SLA notification for ticket ${notification.ticketNumber}`,
          );
        }
      } catch (error) {
        console.error(
          `❌ Error sending notification for ticket ${notification.ticketId}:`,
          error,
        );
      }
    }
  }

  // 9. Email notification helper with business hours context
  static async sendEmailNotification(emailData: any) {
    try {
      const businessHoursNote = emailData.businessHoursOnly
        ? " [Business hours SLA]"
        : " [24/7 SLA]";

      console.log(
        `📧 [${emailData.urgency.toUpperCase()}] Sending to ${emailData.to}:`,
      );
      console.log(`   Subject: ${emailData.subject}${businessHoursNote}`);
      console.log(`   Message: ${emailData.message}`);

      // Integrate with your email service
      // await EmailService.sendSLAAlert({
      //   to: emailData.to,
      //   subject: emailData.subject,
      //   body: emailData.message,
      //   priority: emailData.urgency,
      //   businessHours: emailData.businessHoursOnly
      // });
    } catch (error) {
      console.error("❌ Error sending email notification:", error);
    }
  }

  private static async getActiveUsersByRole(roleKeyword: string) {
    const keyword = roleKeyword.trim().toLowerCase();
    const users = await prisma.users.findMany({
      where: {
        is_active: { not: false },
      },
      select: {
        id: true,
        email: true,
        first_name: true,
        last_name: true,
        user_role: {
          select: {
            name: true,
          },
        },
      },
    });

    return users.filter((user) => {
      const roleName = (user.user_role?.name || "").trim().toLowerCase();
      return roleName === keyword || roleName.includes(keyword);
    });
  }

  // 9. Email notification helper with business hours context
  static async sendNotification(emailData: any) {
    try {
      if (emailData.userId) {
        await prisma.notifications.create({
          data: {
            user_id: emailData.userId,
            type: emailData.type,
            title: emailData.title,
            message: emailData.message,
            ticket_id: emailData.ticket_id,
            read: false,
            sent_via: "in_app",
          },
        });
      } else {
        const supportHeadUsers =
          await this.getActiveUsersByRole("support head");
        const targetUsers =
          supportHeadUsers.length > 0
            ? supportHeadUsers
            : await this.getActiveUsersByRole("admin");

        if (targetUsers.length === 0) {
          console.warn("No Support Head or admin found");
          return;
        }
        await prisma.notifications.createMany({
          data: targetUsers.map((targetUser) => ({
            user_id: targetUser.id,
            type: emailData.type,
            title: emailData.title,
            message: emailData.message,
            ticket_id: emailData.ticket_id,
            read: false,
            sent_via: "in_app",
          })),
        });
      }
    } catch (error) {
      console.error("❌ Error sending email notification:", error);
    }
  }

  // 10. Get SLA dashboard data with business hours context - FIXED
  static async getSLADashboardData() {
    try {
      const now = new Date();
      const isBusinessHours = await this.isCurrentlyBusinessHours();

      const [
        totalTickets,
        breachedTickets,
        withinSLATickets,
        businessHoursTickets,
        pendingSLAs,
      ] = await Promise.all([
        prisma.tickets.count({
          where: { is_deleted: false, status: { notIn: ["Closed", "Resolved"] } },
        }),

        prisma.tickets.count({
          where: {
            is_deleted: false,
            status: { notIn: ["Closed", "Resolved"] },
            sla_status: "Breached",
          },
        }),

        prisma.tickets.count({
          where: {
            is_deleted: false,
            status: { notIn: ["Closed", "Resolved"] },
            sla_status: "Within",
          },
        }),

        prisma.tickets.count({
          where: {
            is_deleted: false,
            status: { notIn: ["Closed", "Resolved"] },
            sla_priority: { business_hours_only: true },
          },
        }),

        prisma.sla_history.count({
          where: {
            status: "Pending",
            ticket_sla_history: {
              is_deleted: false,
              status: { notIn: ["Closed", "Resolved"] },
            },
          },
        }),
      ]);

      return {
        timestamp: now,
        isBusinessHours,
        totalActiveTickets: totalTickets,
        breachedSLAs: breachedTickets,
        withinSLAs: withinSLATickets,
        businessHoursTickets,
        pendingSLAs,
        complianceRate:
          totalTickets > 0
            ? ((totalTickets - breachedTickets) / totalTickets) * 100
            : 100,
        businessHoursStatus: isBusinessHours ? "Active" : "Inactive",
      };
    } catch (error) {
      console.error("❌ Error getting SLA dashboard data:", error);
      return null;
    }
  }

  // **FIXED: Method to mark SLA as Met when resolved**
  // static async markSLAasMet(
  //   ticketId: number,
  //   slaType: "Response" | "Resolution"
  // ) {
  //   try {
  //     await prisma.sla_history.updateMany({
  //       where: {
  //         ticket_id: ticketId,
  //         sla_type: slaType,
  //         status: { in: ["Pending", "Breached"] },
  //       },
  //       data: {
  //         status: "Met",
  //         actual_time: new Date(),
  //       },
  //     });

  //     // Check if all SLAs are now met or breached (no pending ones)
  //     const pendingSLAs = await prisma.sla_history.count({
  //       where: {
  //         ticket_id: ticketId,
  //         status: "Pending",
  //       },
  //     });

  //     if (pendingSLAs === 0) {
  //       // Check if any SLAs are still breached
  //       const breachedSLAs = await prisma.sla_history.count({
  //         where: {
  //           ticket_id: ticketId,
  //           status: "Breached",
  //         },
  //       });

  //       // Only mark as "Met" if no SLAs are breached
  //       const finalStatus = breachedSLAs > 0 ? "Breached" : "Met";

  //       await prisma.tickets.update({
  //         where: { id: ticketId },
  //         data: { sla_status: finalStatus },
  //       });

  //       console.log(
  //         `✅ Updated ticket ${ticketId} SLA status to: ${finalStatus}`
  //       );
  //     }

  //     console.log(`✅ Marked ${slaType} SLA as Met for ticket ${ticketId}`);
  //   } catch (error) {
  //     console.error(`❌ Error marking SLA as met:`, error);
  //   }
  // }

  // 11. Pause SLA for specific ticket
  // static async pauseTicketSLA(ticketId: number, reason?: string) {
  //   try {
  //     await prisma.tickets.update({
  //       where: { id: ticketId },
  //       data: { sla_status: "Paused" },
  //     });
  //     console.log("Puseed 1");

  //     await prisma.ticket_comments.create({
  //       data: {
  //         ticket_id: ticketId,
  //         user_id: null,
  //         comment_text: `⏸️ SLA PAUSED: ${
  //           reason || "Waiting for customer response"
  //         }`,
  //         comment_type: "System",
  //         is_internal: true,
  //       },
  //     });

  //     console.log(`⏸️ Paused SLA for ticket ${ticketId}: ${reason}`);
  //   } catch (error) {
  //     console.error(`❌ Error pausing SLA for ticket ${ticketId}:`, error);
  //   }
  // }
  static async pauseTicketSLA(
    ticketId: number,
    reason = "Waiting for customer",
  ) {
    const now = new Date();

    const ticket = await prisma.tickets.findUnique({
      where: { id: ticketId },
      include: { sla_priority: true },
    });

    if (!ticket || ticket.sla_status === "Paused") return;

    const startFrom = ticket.sla_paused_at || ticket.created_at || now;
    const pr = ticket.sla_priority;

    const usedSeconds = pr?.business_hours_only
      ? BusinessHoursSLACalculator.calculateBusinessHoursBetween(
          startFrom,
          now,
          {
            business_start_time: pr.business_start_time || "09:00:00",
            business_end_time: pr.business_end_time || "17:00:00",
            include_weekends: pr.include_weekends ?? false,
          },
        ) * 3600
      : Math.max(0, (now.getTime() - startFrom.getTime()) / 1000);

    const pausedClaim = await prisma.tickets.updateMany({
      where: {
        id: ticketId,
        sla_status: { not: "Paused" },
      },
      data: {
        sla_status: "Paused",
        sla_paused_at: now,
      },
    });
    if (pausedClaim.count === 0) return;

    await prisma.$transaction([
      prisma.tickets.update({
        where: { id: ticketId },
        data: {
          sla_taken_time_sec:
            (ticket.sla_taken_time_sec || 0) + Math.floor(usedSeconds),
        },
      }),
      prisma.sla_history.updateMany({
        where: {
          ticket_id: ticketId,
          status: "Pending",
        },
        data: {
          paused_at: now,
        },
      }),
      prisma.ticket_comments.create({
        data: {
          ticket_id: ticketId,
          comment_text: ` SLA paused: ${reason}`,
          comment_type: "System",
          is_internal: true,
        },
      }),
    ]);
  }

  static async resumeTicketSLA(ticketId: number) {
    const now = new Date();

    const resumeClaim = await prisma.tickets.updateMany({
      where: { id: ticketId, sla_status: "Paused" },
      data: { sla_status: "Within" },
    });
    if (resumeClaim.count === 0) return;

    const ticket = await prisma.tickets.findUnique({
      where: { id: ticketId },
      include: {
        ticket_sla_history: true,
        sla_priority: true,
      },
    });

    if (!ticket) return;

    const pr = ticket.sla_priority;
    let updatedResolutionDeadline: Date | undefined;

    for (const sla of ticket.ticket_sla_history.filter((s) => s.status === "Pending")) {
      const pauseStart = sla.paused_at || ticket.sla_paused_at;
      if (!pauseStart) continue;

      let extensionMs = 0;

      if (pr?.business_hours_only) {
        const pausedBusinessHours =
          BusinessHoursSLACalculator.calculateBusinessHoursBetween(
            pauseStart,
            now,
            {
              business_start_time: pr.business_start_time || "09:00:00",
              business_end_time: pr.business_end_time || "17:00:00",
              include_weekends: pr.include_weekends ?? false,
            },
          );

        extensionMs = pausedBusinessHours * 60 * 60 * 1000;
      } else {
        extensionMs = Math.max(0, now.getTime() - pauseStart.getTime());
      }

      const newTarget = new Date(sla.target_time.getTime() + extensionMs);

      if (String(sla.sla_type || "").toLowerCase() === "resolution") {
        updatedResolutionDeadline = newTarget;
      }

      await prisma.sla_history.update({
        where: { id: sla.id },
        data: {
          target_time: newTarget,
          paused_at: null,
        },
      });
    }

    const hasBreached = ticket.ticket_sla_history.some(
      (s) => String(s.status || "").toLowerCase() === "breached",
    );

    await prisma.tickets.update({
      where: { id: ticketId },
      data: {
        sla_status: hasBreached ? "Breached" : "Within",
        sla_paused_at: null,
        ...(updatedResolutionDeadline
          ? { sla_deadline: updatedResolutionDeadline }
          : {}),
      },
    });

    await prisma.ticket_comments.create({
      data: {
        ticket_id: ticketId,
        user_id: null,
        comment_text: `SLA resumed after ticket status update.`,
        comment_type: "System",
        is_internal: true,
      },
    });

    console.log(`▶️ SLA resumed correctly for ticket ${ticketId}`);
  }

  // 12. Resume SLA for specific ticket
  // static async resumeTicketSLA(ticketId: number, reason?: string) {
  //   try {
  //     const ticket = await prisma.tickets.findUnique({
  //       where: { id: ticketId },
  //       include: {
  //         ticket_sla_history: { where: { status: "Pending" } },
  //         sla_priority: true,
  //       },
  //     });

  //     if (!ticket || !ticket.sla_priority) return;

  //     // Find the last pause comment to calculate pause duration
  //     const lastPauseComment = await prisma.ticket_comments.findFirst({
  //       where: {
  //         ticket_id: ticketId,
  //         comment_text: { contains: "SLA PAUSED" },
  //       },
  //       orderBy: { created_at: "desc" },
  //     });

  //     if (lastPauseComment && ticket.ticket_sla_history.length > 0) {
  //       const now = new Date();
  //       const pauseDuration =
  //         now.getTime() - lastPauseComment.created_at.getTime();

  //       // Extend all pending SLA deadlines by pause duration
  //       for (const sla of ticket.ticket_sla_history) {
  //         const newDeadline = new Date(
  //           sla.target_time.getTime() + pauseDuration
  //         );

  //         await prisma.sla_history.update({
  //           where: { id: sla.id },
  //           data: { target_time: newDeadline },
  //         });
  //       }

  //       // Update main ticket deadline
  //       if (ticket.sla_deadline) {
  //         await prisma.tickets.update({
  //           where: { id: ticketId },
  //           data: {
  //             sla_deadline: new Date(
  //               ticket.sla_deadline.getTime() + pauseDuration
  //             ),
  //             sla_status: "Within",
  //           },
  //         });
  //       }

  //       await prisma.ticket_comments.create({
  //         data: {
  //           ticket_id: ticketId,
  //           user_id: null,
  //           comment_text: `▶️ SLA RESUMED: Extended deadlines by ${Math.floor(
  //             pauseDuration / (1000 * 60)
  //           )} minutes. ${reason || ""}`,
  //           comment_type: "System",
  //           is_internal: true,
  //         },
  //       });

  //       console.log(
  //         `▶️ Resumed SLA for ticket ${ticketId}, extended by ${Math.floor(
  //           pauseDuration / (1000 * 60)
  //         )} minutes`
  //       );
  //     }
  //   } catch (error) {
  //     console.error(`❌ Error resuming SLA for ticket ${ticketId}:`, error);
  //   }
  // }

  // 13. Force SLA status check for specific ticket (useful for testing)
  static async forceCheckTicket(ticketId: number) {
    try {
      const ticket = await prisma.tickets.findUnique({
        where: { id: ticketId },
        include: {
          ticket_sla_history: { where: { status: "Pending" } },
          sla_priority: true,
          customers: { select: { email: true } },
          agents_user: {
            select: {
              email: true,
              is_active: true,
              manager: true,
              first_name: true,
              last_name: true,
            },
          },
        },
      });

      if (!ticket) {
        console.log(`❌ Ticket ${ticketId} not found`);
        return;
      }

      console.log(
        `🔍 Force checking SLA status for ticket ${ticket.ticket_number}`,
      );

      const slaUpdate = await this.checkTicketSLAStatus(ticket, true);

      // if (slaUpdate && slaUpdate.needsNotification) {
      //   await this.sendSLANotifications([slaUpdate]);
      // }

      return slaUpdate;
    } catch (error) {
      console.error(`❌ Error force checking ticket ${ticketId}:`, error);
    }
  }
}
