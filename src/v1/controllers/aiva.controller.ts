import { Response } from "express";
import { AuthRequest } from "../../middlewares/auth";
import {
  askAiva,
  clearAivaHistory,
  createAivaSession,
  getAivaHistory,
} from "../../utils/aivaAssistant";

export const aivaController = {
  async getHistory(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json({ success: false, error: "Unauthorized" });
        return;
      }

      const sessionId =
        typeof req.query?.sessionId === "string" ? req.query.sessionId : null;
      const data = await getAivaHistory(userId, sessionId);
      res.status(200).json({
        success: true,
        data,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error?.message || "Failed to load Aiva history",
      });
    }
  },

  async createSession(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json({ success: false, error: "Unauthorized" });
        return;
      }

      const data = await createAivaSession(userId);
      res.status(200).json({
        success: true,
        data,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error?.message || "Failed to create new chat",
      });
    }
  },

  async ask(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json({ success: false, error: "Unauthorized" });
        return;
      }

      const question = String(req.body?.question || "").trim();
      if (!question) {
        res.status(400).json({
          success: false,
          error: "Question is required",
        });
        return;
      }

      const sessionId =
        typeof req.body?.sessionId === "string" ? req.body.sessionId : null;
      const result = await askAiva(userId, question, sessionId);
      res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      console.error("❌ Aiva ask error:", error);
      res.status(500).json({
        success: false,
        error: error?.message || "Failed to get answer from Aiva",
      });
    }
  },

  async clearHistory(req: AuthRequest, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        res.status(401).json({ success: false, error: "Unauthorized" });
        return;
      }

      const sessionId =
        typeof req.query?.sessionId === "string" ? req.query.sessionId : null;
      const data = await clearAivaHistory(userId, sessionId);
      res.status(200).json({
        success: true,
        message: sessionId ? "Chat deleted" : "Aiva chat history cleared",
        data,
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error?.message || "Failed to clear Aiva history",
      });
    }
  },
};
