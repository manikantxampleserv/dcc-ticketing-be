import { Request, Response } from "express";
import prisma from "../../utils/prisma.config";
import { paginate } from "../../utils/pagination";
import { validationResult } from "express-validator";
const serializeAgents = (
  agent: any,
  includeCreatedAt = false,
  includeUpdatedAt = false
) => ({
  id: agent.id,
  first_name: agent.first_name,
  last_name: agent.last_name,
  role: agent.role,
  department: agent.department,
  hire_date: agent.hire_date,
  avatar: agent.avatar,
  email: agent.email,
  phone: agent.phone,
  user_id: agent.user_id,
  is_active: agent.is_active,
  ...(includeCreatedAt && { created_at: agent.created_at }),
  ...(includeUpdatedAt && { updated_at: agent.updated_at }),

  users: agent.users
    ? {
        id: agent.users.id,
        email: agent.users.email,
        first_name: agent.users.first_name,
        last_name: agent.users.last_name,
      }
    : undefined,

  agent_role: agent.agent_role
    ? {
        id: agent.agent_role.id,
        name: agent.agent_role.name,
      }
    : undefined,

  agent_department: agent.agent_department
    ? {
        id: agent.agent_department.id,
        department_name: agent.agent_department.department_name,
      }
    : undefined,
  support_ticket_responses: agent.support_ticket_responses
    ? agent.support_ticket_responses.map((response: any) => ({
        id: response.id,
        ticket_id: response.ticket_id,
        agent_id: response.agent_id,
      }))
    : undefined,
  tickets: agent.tickets
    ? agent.tickets.map((ticket: any) => ({
        id: ticket.id,
        ticket_number: ticket.ticket_number,
      }))
    : undefined,
});

export const agentsController = {
  async createAgent(req: Request, res: Response): Promise<void> {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        const firstError = errors.array()[0];
        res.status(400).json({ success: false, error: firstError.msg });
        return;
      }

      const {
        role,
        department,
        hire_date,
        avatar,
        user_id,
        first_name,
        last_name,
        email,
        phone,
        is_active,
      } = req.body;

      const agent = await prisma.agents.create({
        data: {
          role,
          department,
          hire_date,
          avatar,
          user_id,
          first_name,
          last_name,
          email,
          phone,
          is_active,
          created_at: new Date(),
        },
        include: {
          users: true,
          agent_role: true,
          agent_department: true,
        },
      });

      res.status(201).json({
        success: true,
        message: "Agent created successfully",
        data: serializeAgents(agent, true, false),
      });
    } catch (error: any) {
      console.error(error);
      res.status(500).json({
        success: false,
        error: error.message || "Internal Server Error",
      });
    }
  },

  async getAgentById(req: Request, res: Response): Promise<void> {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        const firstError = errors.array()[0];
        res.status(400).json({ success: false, error: firstError.msg });
        return;
      }

      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ success: false, error: "Invalid agent ID" });
        return;
      }

      const agent = await prisma.agents.findUnique({
        where: { id },
        include: {
          users: true,
          agent_role: true,
          agent_department: true,
          support_ticket_responses: true,
          tickets: true,
        },
      });

      if (!agent) {
        res.status(404).json({ success: false, message: "Agent not found" });
        return;
      }

      res.status(200).json({
        success: true,
        message: "Agent retrieved successfully",
        data: serializeAgents(agent, true, true),
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message || "Internal Server Error",
      });
    }
  },

  async updateAgent(req: Request, res: Response): Promise<void> {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        const firstError = errors.array()[0];
        res.status(400).json({ success: false, error: firstError.msg });
        return;
      }

      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ success: false, error: "Invalid agent ID" });
        return;
      }

      const {
        first_name,
        last_name,
        role,
        department,
        hire_date,
        avatar,
        email,
        phone,
        user_id,
        is_active,
      } = req.body;

      const updateData: Record<string, any> = { updated_at: new Date() };
      if (first_name !== undefined) updateData.first_name = first_name;
      if (last_name !== undefined) updateData.last_name = last_name;
      if (role !== undefined) updateData.role = role;
      if (department !== undefined) updateData.department = department;
      if (hire_date !== undefined) updateData.hire_date = hire_date ? new Date(hire_date) : null;
      if (avatar !== undefined) updateData.avatar = avatar;
      if (email !== undefined) updateData.email = email;
      if (phone !== undefined) updateData.phone = phone;
      if (user_id !== undefined) updateData.user_id = user_id === null || user_id === "" ? null : Number(user_id);
      if (is_active !== undefined) updateData.is_active = Boolean(is_active);

      const updatedAgent = await prisma.agents.update({
        where: { id },
        data: updateData,
        include: {
          users: true,
          agent_role: true,
          agent_department: true,
          support_ticket_responses: true,
          tickets: true,
        },
      });

      res.status(200).json({
        success: true,
        message: "Agent updated successfully",
        data: serializeAgents(updatedAgent, true, true),
      });
    } catch (error: any) {
      console.error(error);
      if (error.code === "P2025") {
        res.status(404).json({ success: false, message: "Agent not found" });
      } else {
        res.status(500).json({
          success: false,
          error: error.message || "Internal Server Error",
        });
      }
    }
  },

  async deleteAgent(req: Request, res: Response): Promise<void> {
    try {
      const { id } = req.params;
      const { ids } = req.body || {};

      if (id !== undefined) {
        const numericId = Number(id);
        if (!Number.isInteger(numericId) || numericId <= 0) {
          res.error("Invalid agent ID", 400);
          return;
        }
        const agent = await prisma.agents.findUnique({
          where: { id: numericId },
        });

        if (!agent) {
          res.error("Agent not found", 404);
          return;
        }

        await prisma.agents.delete({ where: { id: numericId } });
        res.success(`Agent with ID ${numericId} deleted successfully`, null, 200);
        return;
      }

      if (Array.isArray(ids) && ids.length > 0) {
        const validIds = ids
          .map((val) => Number(val))
          .filter((n) => Number.isInteger(n) && n > 0);
        if (validIds.length === 0) {
          res.error("No valid agent IDs provided", 400);
          return;
        }
        const deletedAgents = await prisma.agents.deleteMany({
          where: { id: { in: validIds } },
        });

        if (deletedAgents.count === 0) {
          res.error("No agents found for deletion", 404);
          return;
        }
        res.success(
          `${deletedAgents.count} agents deleted successfully`,
          null,
          200
        );
        return;
      }
      res.error(
        "Please provide a valid 'id' or 'ids[]' in the request body",
        400
      );
    } catch (error: any) {
      res.error(error.message, 500);
    }
  },

  async getAllAgents(req: Request, res: Response): Promise<void> {
    try {
      const { page = "1", limit = "10" } = req.query;
      const page_num = parseInt(page as string, 10);
      const limit_num = parseInt(limit as string, 10);

      const { data, pagination } = await paginate({
        model: prisma.agents,
        page: page_num,
        limit: limit_num,
        orderBy: { id: "desc" },
        include: {
          users: true,
          agent_performance: true,
          tickets: true,
          support_ticket_responses: true,
          ticket_history: true,
        },
      });

      res.status(200).json({
        success: true,
        message: "Agents retrieved successfully",
        data: data.map((agent: any) => serializeAgents(agent, true, true)),
        pagination,
      });
    } catch (error: any) {
      console.error(error);
      res.status(500).json({
        success: false,
        error: error.message || "Internal Server Error",
      });
    }
  },
};
