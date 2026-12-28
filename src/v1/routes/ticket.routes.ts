import { Router } from "express";
import { authenticateToken, requireAdmin } from "../../middlewares/auth";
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

    // Run in background
    setImmediate(() => {
      ZendeskTicketImportService.importTickets({
        createdFrom,
        excludedStatuses,
        excludeSolved,
      })
        .then(() => console.log("Import completed"))
        .catch((err) => console.error("Import failed:", err));
    });

    res.json({
      success: true,
      message: "Zendesk initial ticket import started",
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
const cleanDuplicateTickets = async () => {
  const duplicates = await prisma.tickets.groupBy({
    by: ["zendesk_ticket_id"],
    where: {
      zendesk_ticket_id: { not: null },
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
