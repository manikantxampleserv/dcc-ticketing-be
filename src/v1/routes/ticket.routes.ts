import { Router } from "express";
import {
  authenticateToken,
  requireAdmin,
  requireDeletedTicketsAccess,
  requireSuspendedTicketsAccess,
} from "../../middlewares/auth";
import { validate } from "../../middlewares/validate";
import {
  handleUploadErrors,
  uploadMultipleFiles,
  uploadSingleFile,
} from "../../utils/fileUpload";
import { ticketController } from "../controllers/ticketController.controller";
import { ZendeskTicketImportService } from "utils/ZendeskTicketImportService";
import {
  collectTicketFilesFromRecords,
  deleteFilesFromBackblaze,
} from "../../utils/blackbaze";
import prisma from "../../utils/prisma.config";

const router = Router();

(uploadSingleFile("attachment"),
  router.post(
    "/ticket",
    authenticateToken,
    uploadSingleFile("attachment_urls"),
    ticketController.createTicket,
  ));
router.post(
  "/ticket-comment",
  authenticateToken,
  uploadMultipleFiles("attachments", 10), // 👈 MATCH FRONTEND
  handleUploadErrors, // 👈 IMPORTANT
  // uploadSingleFile("attachment"),
  //   upload.single("attachment"),
  ticketController.createComment,
);

router.put(
  "/ticket/:id",
  authenticateToken,
  uploadSingleFile("attachment_urls"),
  ticketController.updateTicket,
);
router.put(
  "/ticket-action/:id",
  authenticateToken,
  ticketController.actionsTicket,
);

router.put(
  "/ticket-merge/:id",
  authenticateToken,
  ticketController.mergeTicket,
);
router.put(
  "/ticket-cc-add/:id",
  authenticateToken,
  ticketController.addCCTicket,
);
router.put(
  "/ticket/:id/unspam",
  authenticateToken,
  ticketController.unspamTicket,
);

router.get("/ticket/:id", authenticateToken, ticketController.getTicketById);

router.get("/ticket", authenticateToken, ticketController.getAllTicket);
router.get(
  "/ticket-for-customer",
  authenticateToken,
  ticketController.getAllTicketForCutomer,
);
router.get("/ticket-list", authenticateToken, ticketController.getListTicket);
router.get(
  "/ticket-unsolved-by-user",
  authenticateToken,
  ticketController.getUnsolvedTicketsByUser,
);

router.delete(
  "/ticket",
  authenticateToken,
  requireAdmin,
  validate,
  ticketController.deleteTicket,
);
router.get(
  "/suspended-tickets",
  authenticateToken,
  requireSuspendedTicketsAccess,
  ticketController.getSuspendedTickets,
);
router.post(
  "/suspended-tickets/recover",
  authenticateToken,
  requireSuspendedTicketsAccess,
  ticketController.recoverSuspendedTickets,
);
router.delete(
  "/suspended-tickets/permanent",
  authenticateToken,
  requireSuspendedTicketsAccess,
  ticketController.permanentlyDeleteSuspendedTickets,
);
router.get(
  "/deleted-tickets",
  authenticateToken,
  requireDeletedTicketsAccess,
  ticketController.getDeletedTickets,
);
router.post(
  "/deleted-tickets/restore",
  authenticateToken,
  requireDeletedTicketsAccess,
  ticketController.restoreTicket,
);
router.delete(
  "/deleted-tickets/permanent",
  authenticateToken,
  requireDeletedTicketsAccess,
  ticketController.permanentlyDeleteTicket,
);
router.post(
  "/remove-duplicate",
  authenticateToken,
  requireAdmin,
  async (req, res) => {
  try {
    await cleanDuplicateTickets();

    res.json({
      success: true,
      message: "Duplicate tickets cleaned successfully",
    });
  } catch (error: any) {
    console.error(error);

    res.status(500).json({
      success: false,
      message: "Cleanup failed",
    });
  }
});
const startZendeskImportHandler = async (req: any, res: any) => {
  try {
    const current = await ZendeskTicketImportService.getImportStatus();
    if (current.isImporting) {
      res.status(200).json({
        success: true,
        message: "Zendesk ticket import is already running",
        data: current,
      });
      return;
    }

    const excludeSolved =
      req.query?.excludeSolved === "true" || req.body?.excludeSolved === true;
    const createdFrom =
      (req.body?.createdFrom || req.query?.createdFrom || null) as string | null;
    const excludedStatuses = Array.isArray(req.body?.excludedStatuses)
      ? req.body.excludedStatuses
      : typeof req.query?.excludedStatuses === "string"
        ? req.query.excludedStatuses.split(",")
        : undefined;
    const syncExistingNumbers =
      req.body?.syncExistingNumbers === undefined
        ? req.query?.syncExistingNumbers !== "false"
        : Boolean(req.body.syncExistingNumbers);
    const sendCustomerEmail =
      req.body?.sendCustomerEmail === true ||
      req.query?.sendCustomerEmail === "true";
    const emailIncludeHistory: "latest" | "full" =
      req.body?.emailIncludeHistory === "full" ||
      req.query?.emailIncludeHistory === "full"
        ? "full"
        : "latest";
    const customEmailMessage =
      typeof req.body?.customEmailMessage === "string"
        ? req.body.customEmailMessage
        : null;

    // Run in background
    setImmediate(() => {
      ZendeskTicketImportService.importTickets({
        createdFrom,
        excludedStatuses,
        excludeSolved,
        syncExistingNumbers,
        sendCustomerEmail,
        emailIncludeHistory,
        customEmailMessage,
      })
        .then(() => console.log("Import completed"))
        .catch((err) => console.error("Import failed:", err));
    });

    res.json({
      success: true,
      message: "Zendesk ticket import started",
      data: await ZendeskTicketImportService.getImportStatus(),
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Import failed",
    });
  }
};

router.get(
  "/import-zendesk-tickets",
  authenticateToken,
  requireAdmin,
  startZendeskImportHandler,
);

router.post(
  "/import-zendesk-tickets",
  authenticateToken,
  requireAdmin,
  startZendeskImportHandler,
);

router.get(
  "/import-zendesk-tickets/status",
  authenticateToken,
  requireAdmin,
  async (_req, res) => {
    res.json({
      success: true,
      data: await ZendeskTicketImportService.getImportStatus(),
    });
  },
);

router.get(
  "/import-zendesk-tickets/continuation-summary",
  authenticateToken,
  requireAdmin,
  async (_req, res) => {
    try {
      const summary =
        await ZendeskTicketImportService.getContinuationEmailSummary();
      res.json({ success: true, data: summary });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: error?.message || "Failed to load continuation email summary",
      });
    }
  },
);

router.post(
  "/import-zendesk-tickets/send-continuation-emails",
  authenticateToken,
  requireAdmin,
  async (req: any, res: any) => {
    try {
      const status = await ZendeskTicketImportService.getImportStatus();
      if (status.isSendingEmails) {
        res.status(200).json({
          success: true,
          message: "Continuation email job is already running",
          data: status.emailJob,
        });
        return;
      }

      const includeHistory: "latest" | "full" =
        req.body?.includeHistory === "full" ? "full" : "latest";
      const customMessage =
        typeof req.body?.customMessage === "string"
          ? req.body.customMessage
          : null;
      const ticketIds = Array.isArray(req.body?.ticketIds)
        ? req.body.ticketIds.map(Number).filter(Boolean)
        : undefined;

      setImmediate(() => {
        ZendeskTicketImportService.sendPendingContinuationEmails({
          includeHistory,
          customMessage,
          ticketIds,
        })
          .then((result) =>
            console.log(
              `Zendesk continuation email job completed: sent=${result.sent}, skipped=${result.skipped}, failed=${result.failed}`,
            ),
          )
          .catch((err) =>
            console.error("Zendesk continuation email job failed:", err),
          );
      });

      res.json({
        success: true,
        message: "Continuation email sending started",
        data: (await ZendeskTicketImportService.getImportStatus()).emailJob,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: error?.message || "Failed to start continuation emails",
      });
    }
  },
);

router.post(
  "/import-zendesk-tickets/backfill-numbers",
  authenticateToken,
  requireAdmin,
  async (_req, res) => {
    try {
      const result =
        await ZendeskTicketImportService.backfillZendeskTicketNumbers();
      res.json({
        success: true,
        message: `Updated ${result.updated} ticket(s) to ZEN- format (${result.alreadyPrefixed} already prefixed${result.conflicts.length ? `, ${result.conflicts.length} conflict(s)` : ""})`,
        data: result,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        message: error?.message || "Failed to backfill ZEN- ticket numbers",
      });
    }
  },
);
const cleanDuplicateTickets = async () => {
  const duplicates = await prisma.tickets.groupBy({
    by: ["zendesk_ticket_id"],
    where: {
      zendesk_ticket_id: { not: null },
      is_deleted: false,
    },
    _count: { zendesk_ticket_id: true },
    having: {
      zendesk_ticket_id: {
        _count: { gt: 1 },
      },
    },
  });

  for (const group of duplicates) {
    if (!group.zendesk_ticket_id) continue;
    const tickets = await prisma.tickets.findMany({
      where: {
        zendesk_ticket_id: group.zendesk_ticket_id,
        is_deleted: false,
      },
      select: {
        id: true,
        ticket_number: true,
        created_at: true,
        _count: {
          select: { ticket_comments: true },
        },
      },
      orderBy: {
        created_at: "asc",
      },
    });

    const withComments = tickets.filter((t) => t._count.ticket_comments > 0);

    let ticketToKeep;

    if (withComments.length > 0) {
      ticketToKeep = withComments[0];
    } else {
      ticketToKeep = tickets[0];
    }

    const toDelete = tickets.filter((t) => t.id !== ticketToKeep.id);

    // console.log("Total ticket ", toDelete);

    for (const t of toDelete) {
      const fullTicket = await prisma.tickets.findUnique({
        where: { id: t.id },
        select: {
          attachment_urls: true,
          description: true,
          ticket_attachments: { select: { file_path: true } },
          ticket_comments: {
            select: { attachment_urls: true, comment_text: true },
          },
        },
      });
      const filesToDelete = fullTicket
        ? collectTicketFilesFromRecords([fullTicket])
        : [];

      await prisma.tickets.delete({
        where: { id: t.id },
      });
      await deleteFilesFromBackblaze(filesToDelete);

      console.log("Deleted ticket:", t.id);
    }

    console.log(
      `Kept ticket ${(ticketToKeep.id, ticketToKeep.ticket_number)} for zendesk_ticket_id ${group.zendesk_ticket_id}`,
    );
  }

  console.log("Cleanup completed");
};
export default router;
