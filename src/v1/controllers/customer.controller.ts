import { Request, Response } from "express";
import { PrismaClient } from "@prisma/client";
import { paginate } from "../../utils/pagination";
import { validationResult } from "express-validator";
import { ensureCustomerExtendedColumns } from "../../utils/customerColumns";
import { buildTicketReportAnalytics } from "../../utils/ticketReport";

const prisma = new PrismaClient();

const serializeCustomer = (
  customer: any,
  includeCreatedAt = false,
  includeUpdatedAt = false,
) => ({
  id: customer.id,
  company_id: customer.company_id,
  first_name: customer.first_name,
  last_name: customer.last_name,
  email: customer.email,
  phone: customer.phone,
  is_active: customer.is_active,
  job_title: customer.job_title,
  support_type: customer?.support_type,
  l1_support_hours: customer?.l1_support_hours,
  l1_support_used_hours: customer?.l1_support_used_hours,
  server_hosted_on: customer?.server_hosted_on,
  server_details: customer?.server_details || "",
  total_ticket_limit: customer?.total_ticket_limit ?? null,
  ticket_count:
    customer?._count?.tickets ??
    (Array.isArray(customer?.tickets) ? customer.tickets.length : 0),
  year_ticket_count: Array.isArray(customer?.tickets)
    ? customer.tickets.filter(
        (t: any) =>
          t?.created_at &&
          new Date(t.created_at).getFullYear() === new Date().getFullYear(),
      ).length
    : 0,
  signed_waiver_form: customer?.signed_waiver_form,
  customer_support_type: customer?.customer_support_type,
  l1_support_applicable: customer?.l1_support_applicable,
  ...(includeCreatedAt && { created_at: customer.created_at }),
  ...(includeUpdatedAt && { updated_at: customer.updated_at }),

  companies: customer.companies
    ? {
        id: customer.companies.id,
        company_name: customer.companies.company_name,
        domain: customer.companies.domain,
      }
    : undefined,
  support_ticket_responses: customer.support_ticket_responses
    ? customer.support_ticket_responses.map((response: any) => ({
        id: response.id,
        ticket_id: response.ticket_id,
        agent_id: response.agent_id,
      }))
    : undefined,
  tickets: customer.tickets
    ? customer.tickets.map((ticket: any) => ({
        id: ticket.id,
        ticket_number: ticket.ticket_number,
      }))
    : undefined,
  // customer_support_type: customer.customer_support_type
  //   ? customer.customer_support_type.map((type: any) => ({
  //       id: type.id,
  //       category_name: type.category_name,
  //     }))
  //   : undefined,
});

export const customerController = {
  async createCustomer(req: Request, res: Response): Promise<void> {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        const firstError = errors.array()[0];
        res.status(400).json({ success: false, error: firstError.msg });
        return;
      }

      const {
        company_id,
        first_name,
        last_name,
        email,
        phone,
        job_title,
        support_type,
        l1_support_hours,
        l1_support_used_hours,
        l1_support_applicable,
        server_hosted_on,
        server_details,
        total_ticket_limit,
        signed_waiver_form,
        is_active,
      } = req.body;

      await ensureCustomerExtendedColumns();

      const parsedTicketLimit =
        total_ticket_limit !== undefined &&
        total_ticket_limit !== null &&
        String(total_ticket_limit).trim() !== ""
          ? Number(total_ticket_limit)
          : null;

      const customer = await prisma.customers.create({
        data: {
          company_id,
          first_name: first_name.trim(),
          last_name: last_name.trim(),
          email: email.trim(),
          phone,
          support_type: Number(support_type),
          l1_support_hours: l1_support_hours?.toString(),
          l1_support_used_hours: l1_support_used_hours?.toString(),
          l1_support_applicable: l1_support_applicable?.toString(),
          server_hosted_on: server_hosted_on?.toString(),
          server_details:
            server_details !== undefined && String(server_details).trim()
              ? String(server_details).trim()
              : null,
          total_ticket_limit:
            parsedTicketLimit !== null && !Number.isNaN(parsedTicketLimit)
              ? parsedTicketLimit
              : null,
          signed_waiver_form: signed_waiver_form?.toString(),
          job_title,
          is_active,
          created_at: new Date(),
        },
        include: {
          companies: true,
          support_ticket_responses: true,
          tickets: true,
          customer_support_type: true,
        },
      });

      res.status(201).json({
        success: true,
        message: "Customer created successfully",
        data: serializeCustomer(customer, true, false),
      });
    } catch (error: any) {
      console.error(error);
      res.status(500).json({
        success: false,
        error: error.message || "Internal Server Error",
      });
    }
  },

  async getCustomerById(req: Request, res: Response): Promise<void> {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        const firstError = errors.array()[0];
        res.status(400).json({ success: false, error: firstError.msg });
        return;
      }

      const id = Number(req.params.id);
      if (isNaN(id)) {
        res.status(400).json({ success: false, error: "Invalid customer ID" });
        return;
      }

      const customer = await prisma.customers.findUnique({
        where: { id },
        include: {
          companies: true,
          support_ticket_responses: true,
          tickets: true,
          customer_support_type: true,
        },
      });

      if (!customer) {
        res.status(404).json({ success: false, message: "Customer not found" });
        return;
      }

      res.status(200).json({
        success: true,
        message: "Customer retrieved successfully",
        data: serializeCustomer(customer, true, true),
      });
    } catch (error: any) {
      res.status(500).json({
        success: false,
        error: error.message || "Internal Server Error",
      });
    }
  },
  async updateCustomer(req: Request, res: Response): Promise<void> {
    try {
      const errors = validationResult(req);
      if (!errors.isEmpty()) {
        const firstError = errors.array()[0];
        res.status(400).json({ success: false, error: firstError.msg });
        return;
      }

      const id = Number(req.params.id);
      if (isNaN(id)) {
        res.status(400).json({ success: false, error: "Invalid customer ID" });
        return;
      }

      // ❌ remove fields that should not be updated directly
      const {
        created_at,
        updated_at,
        company_id,
        support_type,
        l1_support_hours,
        l1_support_used_hours,
        l1_support_applicable,
        server_hosted_on,
        server_details,
        total_ticket_limit,
        signed_waiver_form,
        ...updateData
      } = req.body;

      await ensureCustomerExtendedColumns();

      const parsedTicketLimit =
        total_ticket_limit !== undefined
          ? total_ticket_limit !== null &&
            String(total_ticket_limit).trim() !== "" &&
            !Number.isNaN(Number(total_ticket_limit))
            ? Number(total_ticket_limit)
            : null
          : undefined;

      // ✅ build prisma update data safely
      const prismaData: any = {
        ...updateData,
        // support_type: Number(support_type),
        customer_support_type: support_type
          ? { connect: { id: Number(support_type) } }
          : undefined,
        l1_support_hours: l1_support_hours?.toString(),
        l1_support_used_hours: l1_support_used_hours?.toString(),
        server_hosted_on: server_hosted_on?.toString(),
        ...(server_details !== undefined
          ? {
              server_details: String(server_details).trim()
                ? String(server_details).trim()
                : null,
            }
          : {}),
        ...(parsedTicketLimit !== undefined
          ? { total_ticket_limit: parsedTicketLimit }
          : {}),
        signed_waiver_form: signed_waiver_form?.toString(),
        l1_support_applicable: l1_support_applicable?.toString(),
        updated_at: new Date(),
      };

      // ✅ conditionally connect company
      if (company_id) {
        prismaData.companies = {
          connect: { id: Number(company_id) },
        };
      }

      const updatedCustomer = await prisma.customers.update({
        where: { id },
        data: prismaData,
        include: {
          companies: true,
          support_ticket_responses: true,
          tickets: true,
          customer_support_type: true,
        },
      });

      res.status(200).json({
        success: true,
        message: "Customer updated successfully",
        data: serializeCustomer(updatedCustomer, true, true),
      });
    } catch (error: any) {
      console.error("Customer Error : ", error);

      if (error.code === "P2025") {
        res.status(404).json({
          success: false,
          message: "Customer not found",
        });
      } else {
        res.status(500).json({
          success: false,
          error: error.message || "Internal Server Error",
        });
      }
    }
  },
  async deleteCustomer(req: Request, res: Response): Promise<void> {
    // try {
    //   const id = Number(req.params.id);
    //   if (isNaN(id)) {
    //     res.status(400).json({ success: false, error: "Invalid customer ID" });
    //     return;
    //   }

    //   await prisma.customers.delete({ where: { id } });

    //   res.status(200).json({
    //     success: true,
    //     message: "Customer deleted successfully",
    //   });
    // } catch (error: any) {
    //   console.error(error);
    //   if (error.code === "P2025") {
    //     res.status(404).json({ success: false, message: "Customer not found" });
    //   } else {
    //     res
    //       .status(500)
    //       .json({ success: false, error: "Internal Server Error" });
    //   }
    // }

    try {
      const { id, ids } = req.body;

      if (id && !isNaN(Number(id))) {
        const customer = await prisma.customers.findUnique({
          where: { id: Number(id) },
        });

        if (!customer) {
          res.error("Customer not found", 404);
          return;
        }

        await prisma.customers.delete({ where: { id: Number(id) } });
        res.success(`Customer with ID ${id} deleted successfully`, 200);
        return;
      }

      if (Array.isArray(ids) && ids.length > 0) {
        const deletedCustomer = await prisma.customers.deleteMany({
          where: { id: { in: ids } },
        });

        if (deletedCustomer.count === 0) {
          res.error("No customers found for deletion", 404);
          return;
        }
        res.success(
          `${deletedCustomer.count} customers deleted successfully`,
          200,
        );
        return;
      }
      res.error(
        "Please provide a valid 'id' or 'ids[]' in the request body",
        400,
      );
    } catch (error: any) {
      res.error(error.message, 500);
    }
  },

  async getAllCustomer(req: Request, res: Response): Promise<void> {
    try {
      await ensureCustomerExtendedColumns();
      const { page = "1", limit = "10", search = "" } = req.query;
      const page_num = parseInt(page as string, 10);
      const limit_num = parseInt(limit as string, 10);
      const searchTerm = (search as string).toLowerCase().trim();

      // Base filter object
      let filters: any = {};

      if (searchTerm) {
        const words = searchTerm.split(/\s+/);

        filters.AND = words.map((word) => ({
          OR: [
            { first_name: { contains: word } },
            { last_name: { contains: word } },
            { email: { contains: word } },
            { job_title: { contains: word } },
            { phone: { contains: word } },
          ],
        }));
      }
      // if (searchTerm) {
      //   // If there’s a space, assume “first last”
      //   const parts = searchTerm.split(/\s+/);
      //   if (parts.length >= 2) {
      //     // Use first part for first_name and last part for last_name
      //     const [firstPart, ...rest] = parts;
      //     const lastPart = rest.join(" ");
      //     filters.AND = [
      //       { first_name: { contains: firstPart } },
      //       { last_name: { contains: lastPart } },
      //     ];
      //   } else {
      //     // Single term: OR across all fields
      //     filters.OR = [
      //       { email: { contains: searchTerm } },
      //       { first_name: { contains: searchTerm } },
      //       { last_name: { contains: searchTerm } },
      //       { job_title: { contains: searchTerm } },
      //       { phone: { contains: searchTerm } },
      //     ];
      //   }
      // }
      const { data, pagination } = await paginate({
        model: prisma.customers,
        filters,
        page: page_num,
        limit: limit_num,
        // orderBy: { id: "desc" },
        orderBy: { first_name: "asc" },
        include: {
          companies: true,
          support_ticket_responses: true,
          tickets: true,
          customer_support_type: true,
        },
      });

      res.status(200).json({
        success: true,
        message: "Customers retrieved successfully",
        data: data.map((customer: any) =>
          serializeCustomer(customer, true, true),
        ),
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
  async getAllCustomerOption(req: Request, res: Response): Promise<void> {
    try {
      const { page = "1", limit = "10", search = "" } = req.query;
      const page_num = parseInt(page as string, 10);
      const limit_num = parseInt(limit as string, 10);
      const searchTerm = (search as string).toLowerCase().trim();

      // Base filter object
      let filters: any = {};

      // if (searchTerm) {
      //   // If there’s a space, assume “first last”
      //   const parts = searchTerm.split(/\s+/);
      //   if (parts.length >= 2) {
      //     // Use first part for first_name and last part for last_name
      //     const [firstPart, ...rest] = parts;
      //     const lastPart = rest.join(" ");
      //     filters.AND = [
      //       { first_name: { contains: firstPart } },
      //       { last_name: { contains: lastPart } },
      //     ];
      //   } else {
      //     // Single term: OR across all fields
      //     filters.OR = [
      //       { email: { contains: searchTerm } },
      //       { first_name: { contains: searchTerm } },
      //       { last_name: { contains: searchTerm } },
      //       // { job_title: { contains: searchTerm } },
      //       // { phone: { contains: searchTerm } },
      //     ];
      //   }
      // }
      if (searchTerm) {
        const words = searchTerm.split(/\s+/);

        filters.AND = words.map((word) => ({
          OR: [
            { first_name: { contains: word } },
            { last_name: { contains: word } },
            { email: { contains: word } },
            { job_title: { contains: word } },
            { phone: { contains: word } },
          ],
        }));
      }
      const { data, pagination } = await paginate({
        model: prisma.customers,
        filters,
        page: page_num,
        limit: limit_num,
        // orderBy: { id: "desc" },
        orderBy: { first_name: "asc" },
        select: {
          id: true,
          company_id: true,
          first_name: true,
          last_name: true,
          email: true,
          phone: true,
          is_active: true,
        },
        // include: {
        //   companies: true,
        //   support_ticket_responses: true,
        //   tickets: true,
        //   customer_support_type: true,
        // },
      });

      res.status(200).json({
        success: true,
        message: "Customers retrieved successfully",
        data: data.map((customer: any) =>
          serializeCustomer(customer, true, true),
        ),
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

  async getCustomerTickets(req: Request, res: Response): Promise<void> {
    try {
      await ensureCustomerExtendedColumns();
      const customerId = Number(req.params.id);
      if (isNaN(customerId)) {
        res.status(400).json({ success: false, error: "Invalid customer ID" });
        return;
      }

      const { status, page = "1", limit = "50" } = req.query;
      const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
      const limitNum = Math.min(200, Math.max(1, parseInt(limit as string, 10) || 50));

      const customer = await prisma.customers.findUnique({
        where: { id: customerId },
        include: {
          companies: { select: { id: true, company_name: true } },
          customer_support_type: { select: { id: true, category_name: true } },
        },
      });

      if (!customer) {
        res.status(404).json({ success: false, error: "Customer not found" });
        return;
      }

      const baseWhere: any = customer.email
        ? { OR: [{ customer_id: customerId }, { customer_email: customer.email }] }
        : { customer_id: customerId };

      const filteredWhere: any =
        status && String(status).toLowerCase() !== "all"
          ? { AND: [baseWhere, { status: String(status) }] }
          : baseWhere;

      const [totalCount, statusGroups, tickets] = await Promise.all([
        prisma.tickets.count({ where: baseWhere }),
        prisma.tickets.groupBy({
          by: ["status"],
          where: baseWhere,
          _count: { status: true },
        }),
        prisma.tickets.findMany({
          where: filteredWhere,
          orderBy: { created_at: "desc" },
          skip: (pageNum - 1) * limitNum,
          take: limitNum,
          select: {
            id: true,
            ticket_number: true,
            subject: true,
            status: true,
            sla_status: true,
            created_at: true,
            updated_at: true,
            sla_priority: { select: { id: true, priority: true } },
            categories: { select: { id: true, category_name: true } },
          },
        }),
      ]);

      const statusSummary: Record<string, number> = {};
      statusGroups.forEach((g) => {
        if (g.status) {
          statusSummary[g.status] = g._count.status;
        }
      });

      res.status(200).json({
        success: true,
        message: "Customer tickets retrieved successfully",
        data: {
          customer: serializeCustomer(customer, true, true),
          total_count: totalCount,
          total_ticket_limit: customer.total_ticket_limit ?? null,
          status_summary: statusSummary,
          tickets,
        },
      });
    } catch (error: any) {
      console.error("Error fetching customer tickets:", error);
      res.status(500).json({
        success: false,
        error: error.message || "Internal Server Error",
      });
    }
  },

  async getCustomerReport(req: Request, res: Response): Promise<void> {
    try {
      await ensureCustomerExtendedColumns();
      const customerId = Number(req.params.id);
      if (isNaN(customerId)) {
        res.status(400).json({ success: false, error: "Invalid customer ID" });
        return;
      }

      const customer = await prisma.customers.findUnique({
        where: { id: customerId },
        include: {
          companies: { select: { id: true, company_name: true, domain: true, contact_email: true } },
          customer_support_type: { select: { id: true, category_name: true } },
        },
      });

      if (!customer) {
        res.status(404).json({ success: false, error: "Customer not found" });
        return;
      }

      const baseWhere: any = customer.email
        ? { OR: [{ customer_id: customerId }, { customer_email: customer.email }] }
        : { customer_id: customerId };

      const tickets = await prisma.tickets.findMany({
        where: baseWhere,
        orderBy: { created_at: "desc" },
        select: {
          id: true,
          ticket_number: true,
          subject: true,
          status: true,
          sla_status: true,
          support_level_id: true,
          source: true,
          created_at: true,
          updated_at: true,
          resolved_at: true,
          closed_at: true,
          time_spent_minutes: true,
          customer_satisfaction_rating: true,
          customer_name: true,
          customer_email: true,
          sla_priority: { select: { id: true, priority: true } },
          categories: { select: { id: true, category_name: true } },
          agents_user: { select: { id: true, first_name: true, last_name: true, email: true } },
        },
      });

      const report = buildTicketReportAnalytics(tickets, req.query.year);
      const supportLevelCounts: Record<string, number> = {};
      for (const t of tickets) {
        const key = (t.support_level_id || "OTHER").trim().toUpperCase();
        supportLevelCounts[key] = (supportLevelCounts[key] || 0) + 1;
      }

      res.status(200).json({
        success: true,
        message: "Customer report generated successfully",
        data: {
          customer: serializeCustomer(customer, true, true),
          total_ticket_limit: customer.total_ticket_limit ?? null,
          support_level_counts: supportLevelCounts,
          ...report,
        },
      });
    } catch (error: any) {
      console.error("Error generating customer report:", error);
      res.status(500).json({
        success: false,
        error: error.message || "Internal Server Error",
      });
    }
  },
};
