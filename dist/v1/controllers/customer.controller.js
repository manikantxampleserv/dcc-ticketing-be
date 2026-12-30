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
var __rest = (this && this.__rest) || function (s, e) {
    var t = {};
    for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p) && e.indexOf(p) < 0)
        t[p] = s[p];
    if (s != null && typeof Object.getOwnPropertySymbols === "function")
        for (var i = 0, p = Object.getOwnPropertySymbols(s); i < p.length; i++) {
            if (e.indexOf(p[i]) < 0 && Object.prototype.propertyIsEnumerable.call(s, p[i]))
                t[p[i]] = s[p[i]];
        }
    return t;
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.customerController = void 0;
const client_1 = require("@prisma/client");
const pagination_1 = require("../../utils/pagination");
const express_validator_1 = require("express-validator");
const customerColumns_1 = require("../../utils/customerColumns");
const ticketReport_1 = require("../../utils/ticketReport");
const exceljs_1 = __importDefault(require("exceljs"));
const prisma = new client_1.PrismaClient();
const serializeCustomer = (customer, includeCreatedAt = false, includeUpdatedAt = false) => {
    var _a, _b, _c;
    return (Object.assign(Object.assign(Object.assign({ id: customer.id, company_id: customer.company_id, first_name: customer.first_name, last_name: customer.last_name, email: customer.email, phone: customer.phone, is_active: customer.is_active, job_title: customer.job_title, support_type: customer === null || customer === void 0 ? void 0 : customer.support_type, l1_support_hours: customer === null || customer === void 0 ? void 0 : customer.l1_support_hours, l1_support_used_hours: customer === null || customer === void 0 ? void 0 : customer.l1_support_used_hours, server_hosted_on: customer === null || customer === void 0 ? void 0 : customer.server_hosted_on, server_details: (customer === null || customer === void 0 ? void 0 : customer.server_details) || "", total_ticket_limit: (_a = customer === null || customer === void 0 ? void 0 : customer.total_ticket_limit) !== null && _a !== void 0 ? _a : null, ticket_count: (_c = (_b = customer === null || customer === void 0 ? void 0 : customer._count) === null || _b === void 0 ? void 0 : _b.tickets) !== null && _c !== void 0 ? _c : (Array.isArray(customer === null || customer === void 0 ? void 0 : customer.tickets) ? customer.tickets.length : 0), year_ticket_count: Array.isArray(customer === null || customer === void 0 ? void 0 : customer.tickets)
            ? customer.tickets.filter((t) => (t === null || t === void 0 ? void 0 : t.created_at) &&
                new Date(t.created_at).getFullYear() === new Date().getFullYear()).length
            : 0, signed_waiver_form: customer === null || customer === void 0 ? void 0 : customer.signed_waiver_form, customer_support_type: customer === null || customer === void 0 ? void 0 : customer.customer_support_type, l1_support_applicable: customer === null || customer === void 0 ? void 0 : customer.l1_support_applicable }, (includeCreatedAt && { created_at: customer.created_at })), (includeUpdatedAt && { updated_at: customer.updated_at })), { companies: customer.companies
            ? {
                id: customer.companies.id,
                company_name: customer.companies.company_name,
                domain: customer.companies.domain,
            }
            : undefined, support_ticket_responses: customer.support_ticket_responses
            ? customer.support_ticket_responses.map((response) => ({
                id: response.id,
                ticket_id: response.ticket_id,
                agent_id: response.agent_id,
            }))
            : undefined, tickets: customer.tickets
            ? customer.tickets.map((ticket) => ({
                id: ticket.id,
                ticket_number: ticket.ticket_number,
            }))
            : undefined }));
};
exports.customerController = {
    createCustomer(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const errors = (0, express_validator_1.validationResult)(req);
                if (!errors.isEmpty()) {
                    const firstError = errors.array()[0];
                    res.status(400).json({ success: false, error: firstError.msg });
                    return;
                }
                const { company_id, first_name, last_name, email, phone, job_title, support_type, l1_support_hours, l1_support_used_hours, l1_support_applicable, server_hosted_on, server_details, total_ticket_limit, signed_waiver_form, is_active, } = req.body;
                yield (0, customerColumns_1.ensureCustomerExtendedColumns)();
                const parsedTicketLimit = total_ticket_limit !== undefined &&
                    total_ticket_limit !== null &&
                    String(total_ticket_limit).trim() !== ""
                    ? Number(total_ticket_limit)
                    : null;
                const customer = yield prisma.customers.create({
                    data: {
                        company_id,
                        first_name: first_name.trim(),
                        last_name: last_name.trim(),
                        email: email.trim(),
                        phone,
                        support_type: Number(support_type),
                        l1_support_hours: l1_support_hours === null || l1_support_hours === void 0 ? void 0 : l1_support_hours.toString(),
                        l1_support_used_hours: l1_support_used_hours === null || l1_support_used_hours === void 0 ? void 0 : l1_support_used_hours.toString(),
                        l1_support_applicable: l1_support_applicable === null || l1_support_applicable === void 0 ? void 0 : l1_support_applicable.toString(),
                        server_hosted_on: server_hosted_on === null || server_hosted_on === void 0 ? void 0 : server_hosted_on.toString(),
                        server_details: server_details !== undefined && String(server_details).trim()
                            ? String(server_details).trim()
                            : null,
                        total_ticket_limit: parsedTicketLimit !== null && !Number.isNaN(parsedTicketLimit)
                            ? parsedTicketLimit
                            : null,
                        signed_waiver_form: signed_waiver_form === null || signed_waiver_form === void 0 ? void 0 : signed_waiver_form.toString(),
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
            }
            catch (error) {
                console.error(error);
                res.status(500).json({
                    success: false,
                    error: error.message || "Internal Server Error",
                });
            }
        });
    },
    getCustomerById(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const errors = (0, express_validator_1.validationResult)(req);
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
                const customer = yield prisma.customers.findUnique({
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
            }
            catch (error) {
                res.status(500).json({
                    success: false,
                    error: error.message || "Internal Server Error",
                });
            }
        });
    },
    updateCustomer(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const errors = (0, express_validator_1.validationResult)(req);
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
                const _a = req.body, { created_at, updated_at, company_id, support_type, l1_support_hours, l1_support_used_hours, l1_support_applicable, server_hosted_on, server_details, total_ticket_limit, signed_waiver_form } = _a, updateData = __rest(_a, ["created_at", "updated_at", "company_id", "support_type", "l1_support_hours", "l1_support_used_hours", "l1_support_applicable", "server_hosted_on", "server_details", "total_ticket_limit", "signed_waiver_form"]);
                yield (0, customerColumns_1.ensureCustomerExtendedColumns)();
                const parsedTicketLimit = total_ticket_limit !== undefined
                    ? total_ticket_limit !== null &&
                        String(total_ticket_limit).trim() !== "" &&
                        !Number.isNaN(Number(total_ticket_limit))
                        ? Number(total_ticket_limit)
                        : null
                    : undefined;
                // ✅ build prisma update data safely
                const prismaData = Object.assign(Object.assign(Object.assign(Object.assign(Object.assign({}, updateData), { 
                    // support_type: Number(support_type),
                    customer_support_type: support_type
                        ? { connect: { id: Number(support_type) } }
                        : undefined, l1_support_hours: l1_support_hours === null || l1_support_hours === void 0 ? void 0 : l1_support_hours.toString(), l1_support_used_hours: l1_support_used_hours === null || l1_support_used_hours === void 0 ? void 0 : l1_support_used_hours.toString(), server_hosted_on: server_hosted_on === null || server_hosted_on === void 0 ? void 0 : server_hosted_on.toString() }), (server_details !== undefined
                    ? {
                        server_details: String(server_details).trim()
                            ? String(server_details).trim()
                            : null,
                    }
                    : {})), (parsedTicketLimit !== undefined
                    ? { total_ticket_limit: parsedTicketLimit }
                    : {})), { signed_waiver_form: signed_waiver_form === null || signed_waiver_form === void 0 ? void 0 : signed_waiver_form.toString(), l1_support_applicable: l1_support_applicable === null || l1_support_applicable === void 0 ? void 0 : l1_support_applicable.toString(), updated_at: new Date() });
                // ✅ conditionally connect company
                if (company_id) {
                    prismaData.companies = {
                        connect: { id: Number(company_id) },
                    };
                }
                const updatedCustomer = yield prisma.customers.update({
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
            }
            catch (error) {
                console.error("Customer Error : ", error);
                if (error.code === "P2025") {
                    res.status(404).json({
                        success: false,
                        message: "Customer not found",
                    });
                }
                else {
                    res.status(500).json({
                        success: false,
                        error: error.message || "Internal Server Error",
                    });
                }
            }
        });
    },
    deleteCustomer(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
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
                    const customer = yield prisma.customers.findUnique({
                        where: { id: Number(id) },
                    });
                    if (!customer) {
                        res.error("Customer not found", 404);
                        return;
                    }
                    yield prisma.customers.delete({ where: { id: Number(id) } });
                    res.success(`Customer with ID ${id} deleted successfully`, 200);
                    return;
                }
                if (Array.isArray(ids) && ids.length > 0) {
                    const deletedCustomer = yield prisma.customers.deleteMany({
                        where: { id: { in: ids } },
                    });
                    if (deletedCustomer.count === 0) {
                        res.error("No customers found for deletion", 404);
                        return;
                    }
                    res.success(`${deletedCustomer.count} customers deleted successfully`, 200);
                    return;
                }
                res.error("Please provide a valid 'id' or 'ids[]' in the request body", 400);
            }
            catch (error) {
                res.error(error.message, 500);
            }
        });
    },
    getAllCustomer(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                yield (0, customerColumns_1.ensureCustomerExtendedColumns)();
                const { page = "1", limit = "10", search = "" } = req.query;
                const page_num = parseInt(page, 10);
                const limit_num = parseInt(limit, 10);
                const searchTerm = search.toLowerCase().trim();
                // Base filter object
                let filters = {};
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
                const { data, pagination } = yield (0, pagination_1.paginate)({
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
                    data: data.map((customer) => serializeCustomer(customer, true, true)),
                    pagination,
                });
            }
            catch (error) {
                console.error(error);
                res.status(500).json({
                    success: false,
                    error: error.message || "Internal Server Error",
                });
            }
        });
    },
    getAllCustomerOption(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const { page = "1", limit = "10", search = "" } = req.query;
                const page_num = parseInt(page, 10);
                const limit_num = parseInt(limit, 10);
                const searchTerm = search.toLowerCase().trim();
                // Base filter object
                let filters = {};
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
                const { data, pagination } = yield (0, pagination_1.paginate)({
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
                    data: data.map((customer) => serializeCustomer(customer, true, true)),
                    pagination,
                });
            }
            catch (error) {
                console.error(error);
                res.status(500).json({
                    success: false,
                    error: error.message || "Internal Server Error",
                });
            }
        });
    },
    getCustomerTickets(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                yield (0, customerColumns_1.ensureCustomerExtendedColumns)();
                const customerId = Number(req.params.id);
                if (isNaN(customerId)) {
                    res.status(400).json({ success: false, error: "Invalid customer ID" });
                    return;
                }
                const { status, page = "1", limit = "50" } = req.query;
                const pageNum = Math.max(1, parseInt(page, 10) || 1);
                const limitNum = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));
                const customer = yield prisma.customers.findUnique({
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
                const baseWhere = customer.email
                    ? {
                        is_deleted: false,
                        OR: [{ customer_id: customerId }, { customer_email: customer.email }],
                    }
                    : { customer_id: customerId, is_deleted: false };
                const filteredWhere = status && String(status).toLowerCase() !== "all"
                    ? { AND: [baseWhere, { status: String(status) }] }
                    : baseWhere;
                const [totalCount, statusGroups, tickets] = yield Promise.all([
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
                const statusSummary = {};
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
                        total_ticket_limit: (_a = customer.total_ticket_limit) !== null && _a !== void 0 ? _a : null,
                        status_summary: statusSummary,
                        tickets,
                    },
                });
            }
            catch (error) {
                console.error("Error fetching customer tickets:", error);
                res.status(500).json({
                    success: false,
                    error: error.message || "Internal Server Error",
                });
            }
        });
    },
    getCustomerReport(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a;
            try {
                yield (0, customerColumns_1.ensureCustomerExtendedColumns)();
                const customerId = Number(req.params.id);
                if (isNaN(customerId)) {
                    res.status(400).json({ success: false, error: "Invalid customer ID" });
                    return;
                }
                const customer = yield prisma.customers.findUnique({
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
                const baseWhere = customer.email
                    ? {
                        is_deleted: false,
                        OR: [{ customer_id: customerId }, { customer_email: customer.email }],
                    }
                    : { customer_id: customerId, is_deleted: false };
                const tickets = yield prisma.tickets.findMany({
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
                const report = (0, ticketReport_1.buildTicketReportAnalytics)(tickets, req.query.year);
                const supportLevelCounts = {};
                for (const t of tickets) {
                    const key = (t.support_level_id || "OTHER").trim().toUpperCase();
                    supportLevelCounts[key] = (supportLevelCounts[key] || 0) + 1;
                }
                res.status(200).json({
                    success: true,
                    message: "Customer report generated successfully",
                    data: Object.assign({ customer: serializeCustomer(customer, true, true), total_ticket_limit: (_a = customer.total_ticket_limit) !== null && _a !== void 0 ? _a : null, support_level_counts: supportLevelCounts }, report),
                });
            }
            catch (error) {
                console.error("Error generating customer report:", error);
                res.status(500).json({
                    success: false,
                    error: error.message || "Internal Server Error",
                });
            }
        });
    },
    /**
     * Export customers and/or non-customer ticket requesters as CSV.
     * Query param `type`: "only_customer" | "not_customer" | "all" (default: "all")
     */
    exportCustomers(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c, _d, _e;
            try {
                const rawType = String(req.query.type || "all").toLowerCase();
                const exportType = rawType === "only_customer" || rawType === "not_customer" || rawType === "all"
                    ? rawType
                    : "all";
                const customers = yield prisma.customers.findMany({
                    select: {
                        id: true,
                        first_name: true,
                        last_name: true,
                        email: true,
                        phone: true,
                        job_title: true,
                        is_active: true,
                        server_hosted_on: true,
                        server_details: true,
                        total_ticket_limit: true,
                        signed_waiver_form: true,
                        l1_support_applicable: true,
                        l1_support_hours: true,
                        l1_support_used_hours: true,
                        created_at: true,
                        updated_at: true,
                        companies: {
                            select: {
                                company_name: true,
                            },
                        },
                        customer_support_type: {
                            select: {
                                category_name: true,
                            },
                        },
                    },
                    orderBy: { id: "asc" },
                });
                const escapeCsv = (value) => {
                    if (/[",\r\n]/.test(value)) {
                        return `"${value.replace(/"/g, '""')}"`;
                    }
                    return value;
                };
                if (exportType === "only_customer") {
                    const header = [
                        "ID",
                        "First Name",
                        "Last Name",
                        "Email",
                        "Phone",
                        "Job Title",
                        "Company",
                        "Support Type",
                        "Active",
                        "Server Hosted On",
                        "Server Details",
                        "Total Ticket Limit",
                        "Signed Waiver Form",
                        "L1 Support Applicable",
                        "L1 Support Hours",
                        "L1 Support Used Hours",
                        "Created At",
                        "Updated At",
                    ].join(",");
                    const csvLines = customers.map((c) => {
                        var _a, _b, _c;
                        return [
                            escapeCsv(String(c.id)),
                            escapeCsv(c.first_name || ""),
                            escapeCsv(c.last_name || ""),
                            escapeCsv(((_a = c.email) === null || _a === void 0 ? void 0 : _a.trim()) || ""),
                            escapeCsv(c.phone || ""),
                            escapeCsv(c.job_title || ""),
                            escapeCsv(((_b = c.companies) === null || _b === void 0 ? void 0 : _b.company_name) || ""),
                            escapeCsv(((_c = c.customer_support_type) === null || _c === void 0 ? void 0 : _c.category_name) || ""),
                            escapeCsv(c.is_active ? "Yes" : "No"),
                            escapeCsv(c.server_hosted_on || ""),
                            escapeCsv(c.server_details || ""),
                            escapeCsv(c.total_ticket_limit !== null && c.total_ticket_limit !== undefined
                                ? String(c.total_ticket_limit)
                                : ""),
                            escapeCsv(c.signed_waiver_form || ""),
                            escapeCsv(c.l1_support_applicable || ""),
                            escapeCsv(c.l1_support_hours || ""),
                            escapeCsv(c.l1_support_used_hours || ""),
                            escapeCsv(c.created_at ? c.created_at.toISOString() : ""),
                            escapeCsv(c.updated_at ? c.updated_at.toISOString() : ""),
                        ].join(",");
                    });
                    const csvContent = "\uFEFF" + [header, ...csvLines].join("\r\n");
                    res.setHeader("Content-Type", "text/csv; charset=utf-8");
                    res.setHeader("Content-Disposition", `attachment; filename="customers-only_customer.csv"`);
                    res.status(200).send(csvContent);
                    return;
                }
                const customerEmailSet = new Set();
                for (const c of customers) {
                    const normalized = (_a = c.email) === null || _a === void 0 ? void 0 : _a.trim().toLowerCase();
                    if (normalized) {
                        customerEmailSet.add(normalized);
                    }
                }
                const rows = [];
                if (exportType === "all") {
                    for (const c of customers) {
                        rows.push({
                            name: `${c.first_name || ""} ${c.last_name || ""}`.trim(),
                            email: ((_b = c.email) === null || _b === void 0 ? void 0 : _b.trim()) || "",
                            type: "Customer",
                            company: ((_c = c.companies) === null || _c === void 0 ? void 0 : _c.company_name) || "",
                            phone: c.phone || "",
                        });
                    }
                }
                if (exportType === "not_customer" || exportType === "all") {
                    const nonCustomerTickets = yield prisma.tickets.findMany({
                        where: {
                            is_deleted: false,
                            customer_id: null,
                            customer_email: { not: null },
                        },
                        select: {
                            customer_name: true,
                            customer_email: true,
                        },
                        orderBy: { id: "asc" },
                    });
                    const uniqueRequesters = new Map();
                    for (const t of nonCustomerTickets) {
                        const email = ((_d = t.customer_email) === null || _d === void 0 ? void 0 : _d.trim()) || "";
                        const normalized = email.toLowerCase();
                        if (!normalized || customerEmailSet.has(normalized)) {
                            continue;
                        }
                        const name = ((_e = t.customer_name) === null || _e === void 0 ? void 0 : _e.trim()) || "";
                        const existing = uniqueRequesters.get(normalized);
                        if (!existing) {
                            uniqueRequesters.set(normalized, { name, email });
                        }
                        else if (!existing.name && name) {
                            existing.name = name;
                        }
                    }
                    for (const reqInfo of uniqueRequesters.values()) {
                        rows.push({
                            name: reqInfo.name,
                            email: reqInfo.email,
                            type: "Not Customer",
                            company: "",
                            phone: "",
                        });
                    }
                }
                const header = ["Name", "Email", "Type", "Company", "Phone"].join(",");
                const csvLines = rows.map((r) => [
                    escapeCsv(r.name),
                    escapeCsv(r.email),
                    escapeCsv(r.type),
                    escapeCsv(r.company),
                    escapeCsv(r.phone),
                ].join(","));
                const csvContent = "\uFEFF" + [header, ...csvLines].join("\r\n");
                res.setHeader("Content-Type", "text/csv; charset=utf-8");
                res.setHeader("Content-Disposition", `attachment; filename="customers-${exportType}.csv"`);
                res.status(200).send(csvContent);
            }
            catch (error) {
                console.error("Error exporting customers:", error);
                res.status(500).json({
                    success: false,
                    error: error.message || "Internal Server Error",
                });
            }
        });
    },
    /**
     * Import customers from an Excel (.xlsx / .xls) file.
     */
    importCustomers(req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            var _a, _b, _c;
            try {
                if (!req.file || !req.file.buffer) {
                    res.status(400).json({
                        success: false,
                        message: "Please upload an Excel file",
                    });
                    return;
                }
                yield (0, customerColumns_1.ensureCustomerExtendedColumns)();
                const workbook = new exceljs_1.default.Workbook();
                yield workbook.xlsx.load(req.file.buffer);
                const worksheet = workbook.worksheets[0];
                if (!worksheet || worksheet.rowCount < 2) {
                    res.status(400).json({
                        success: false,
                        message: "Excel file is empty or has no data rows",
                    });
                    return;
                }
                const normalizeHeader = (val) => String(val !== null && val !== void 0 ? val : "")
                    .trim()
                    .toLowerCase()
                    .replace(/[\s-]+/g, "_");
                const cellToString = (val) => {
                    if (val === null || val === undefined)
                        return "";
                    if (typeof val === "object") {
                        if (val.text)
                            return String(val.text).trim();
                        if (val.result !== undefined)
                            return String(val.result).trim();
                        if (Array.isArray(val.richText)) {
                            return val.richText.map((r) => r.text || "").join("").trim();
                        }
                    }
                    return String(val).trim();
                };
                const headerRow = worksheet.getRow(1);
                const colMap = {};
                headerRow.eachCell((cell, colNumber) => {
                    const key = normalizeHeader(cellToString(cell.value));
                    if (key) {
                        colMap[key] = colNumber;
                    }
                });
                const getCol = (row, ...keys) => {
                    for (const k of keys) {
                        const idx = colMap[k];
                        if (idx !== undefined) {
                            const val = cellToString(row.getCell(idx).value);
                            if (val)
                                return val;
                        }
                    }
                    return "";
                };
                const [companies, categories, existingCustomers] = yield Promise.all([
                    prisma.companies.findMany({ select: { id: true, company_name: true } }),
                    prisma.categories.findMany({ select: { id: true, category_name: true } }),
                    prisma.customers.findMany({ select: { email: true } }),
                ]);
                const companyByName = new Map();
                for (const comp of companies) {
                    if (comp.company_name) {
                        companyByName.set(comp.company_name.trim().toLowerCase(), comp.id);
                    }
                }
                const defaultCompanyId = (_a = companies[0]) === null || _a === void 0 ? void 0 : _a.id;
                if (!defaultCompanyId) {
                    res.status(400).json({
                        success: false,
                        message: "No company exists in the system. Please create a company first.",
                    });
                    return;
                }
                const categoryByName = new Map();
                for (const cat of categories) {
                    if (cat.category_name) {
                        categoryByName.set(cat.category_name.trim().toLowerCase(), cat.id);
                    }
                }
                const existingEmails = new Set();
                for (const c of existingCustomers) {
                    const e = (_b = c.email) === null || _b === void 0 ? void 0 : _b.trim().toLowerCase();
                    if (e)
                        existingEmails.add(e);
                }
                let imported = 0;
                let skipped = 0;
                for (let rowNum = 2; rowNum <= worksheet.rowCount; rowNum++) {
                    const row = worksheet.getRow(rowNum);
                    let firstName = getCol(row, "first_name", "firstname");
                    let lastName = getCol(row, "last_name", "lastname");
                    const fullName = getCol(row, "name", "customer_name", "full_name");
                    if (!firstName && fullName) {
                        const parts = fullName.split(/\s+/);
                        firstName = parts[0] || "";
                        lastName = lastName || parts.slice(1).join(" ");
                    }
                    const email = getCol(row, "email", "email_address");
                    if (!firstName && !email) {
                        continue; // empty row
                    }
                    if (!firstName) {
                        firstName = email.split("@")[0] || "Customer";
                    }
                    const normalizedEmail = email.toLowerCase();
                    if (normalizedEmail && existingEmails.has(normalizedEmail)) {
                        skipped++;
                        continue;
                    }
                    const companyStr = getCol(row, "company", "company_name", "company_id");
                    let companyId = defaultCompanyId;
                    if (companyStr) {
                        const asNum = Number(companyStr);
                        if (!Number.isNaN(asNum) && companies.some((c) => c.id === asNum)) {
                            companyId = asNum;
                        }
                        else {
                            const matched = companyByName.get(companyStr.toLowerCase());
                            if (matched)
                                companyId = matched;
                        }
                    }
                    const supportTypeStr = getCol(row, "support_type", "support");
                    let supportTypeId = null;
                    if (supportTypeStr) {
                        const asNum = Number(supportTypeStr);
                        if (!Number.isNaN(asNum) && categories.some((c) => c.id === asNum)) {
                            supportTypeId = asNum;
                        }
                        else {
                            supportTypeId = (_c = categoryByName.get(supportTypeStr.toLowerCase())) !== null && _c !== void 0 ? _c : null;
                        }
                    }
                    const activeStr = getCol(row, "is_active", "active", "status").toLowerCase();
                    const isActive = activeStr === "no" || activeStr === "false" || activeStr === "0" || activeStr === "inactive"
                        ? false
                        : true;
                    const ticketLimitStr = getCol(row, "total_ticket_limit", "ticket_limit");
                    const totalTicketLimit = ticketLimitStr && !Number.isNaN(Number(ticketLimitStr))
                        ? Number(ticketLimitStr)
                        : null;
                    yield prisma.customers.create({
                        data: {
                            company_id: companyId,
                            first_name: firstName,
                            last_name: lastName || null,
                            email: email || null,
                            phone: getCol(row, "phone", "phone_number", "mobile") || null,
                            job_title: getCol(row, "job_title", "jobtitle", "title") || null,
                            is_active: isActive,
                            support_type: supportTypeId,
                            server_hosted_on: getCol(row, "server_hosted_on") || null,
                            server_details: getCol(row, "server_details") || null,
                            total_ticket_limit: totalTicketLimit,
                            signed_waiver_form: getCol(row, "signed_waiver_form") || null,
                            l1_support_applicable: getCol(row, "l1_support_applicable") || null,
                            l1_support_hours: getCol(row, "l1_support_hours") || null,
                            l1_support_used_hours: getCol(row, "l1_support_used_hours") || null,
                        },
                    });
                    if (normalizedEmail) {
                        existingEmails.add(normalizedEmail);
                    }
                    imported++;
                }
                res.status(200).json({
                    success: true,
                    message: `Imported ${imported} customer(s)${skipped > 0 ? `, skipped ${skipped} duplicate(s)` : ""}`,
                    data: {
                        imported,
                        skipped,
                    },
                });
            }
            catch (error) {
                console.error("Error importing customers:", error);
                res.status(500).json({
                    success: false,
                    error: error.message || "Internal Server Error",
                });
            }
        });
    },
    /**
     * Download sample Excel template for customer import (with static sample data and instructions sheet).
     */
    downloadImportSample(_req, res) {
        return __awaiter(this, void 0, void 0, function* () {
            try {
                const workbook = new exceljs_1.default.Workbook();
                // Sheet 1: Static Sample Data (must remain first sheet for importCustomers)
                const dataSheet = workbook.addWorksheet("Customers");
                const headers = [
                    "First Name",
                    "Last Name",
                    "Email",
                    "Phone",
                    "Job Title",
                    "Company",
                    "Support Type",
                    "Is Active",
                    "Total Ticket Limit",
                    "Server Hosted On",
                    "Server Details",
                    "Signed Waiver Form",
                    "L1 Support Applicable",
                    "L1 Support Hours",
                    "L1 Support Used Hours",
                ];
                const headerRow = dataSheet.addRow(headers);
                headerRow.font = { bold: true, color: { argb: "FFFFFFFF" } };
                headerRow.fill = {
                    type: "pattern",
                    pattern: "solid",
                    fgColor: { argb: "FF1D4ED8" },
                };
                // Static sample rows
                dataSheet.addRow([
                    "John",
                    "Doe",
                    "john.doe@example.com",
                    "+1-555-0100",
                    "IT Manager",
                    "Acme Corp",
                    "Standard",
                    "Yes",
                    100,
                    "AWS",
                    "us-east-1 production cluster",
                    "Yes",
                    "Yes",
                    "40",
                    "5",
                ]);
                dataSheet.addRow([
                    "Jane",
                    "Smith",
                    "jane.smith@example.com",
                    "+1-555-0101",
                    "Operations Lead",
                    "Acme Corp",
                    "Premium",
                    "Yes",
                    250,
                    "Azure",
                    "West Europe App Service",
                    "No",
                    "No",
                    "",
                    "",
                ]);
                dataSheet.columns.forEach((col) => {
                    col.width = 22;
                });
                // Sheet 2: Instructions
                const instructionSheet = workbook.addWorksheet("Instructions");
                const instHeader = instructionSheet.addRow([
                    "Column",
                    "Required",
                    "Description & Accepted Values",
                ]);
                instHeader.font = { bold: true, color: { argb: "FFFFFFFF" } };
                instHeader.fill = {
                    type: "pattern",
                    pattern: "solid",
                    fgColor: { argb: "FF0F766E" },
                };
                const instructions = [
                    ["First Name", "Recommended", "Customer first name. If omitted, derived from Email before '@' or defaults to 'Customer'."],
                    ["Last Name", "Optional", "Customer last name."],
                    ["Email", "Recommended", "Unique email address. Rows with an email already in the system are skipped as duplicates."],
                    ["Phone", "Optional", "Contact phone number."],
                    ["Job Title", "Optional", "Customer job title or role."],
                    ["Company", "Optional", "Company name or numeric Company ID. Defaults to the first company if omitted or unmatched."],
                    ["Support Type", "Optional", "Category name or numeric Category ID."],
                    ["Is Active", "Optional", "Yes / No (also accepts true/false, 1/0, active/inactive). Defaults to Yes."],
                    ["Total Ticket Limit", "Optional", "Numeric limit for total tickets (e.g. 100)."],
                    ["Server Hosted On", "Optional", "Hosting provider or environment (e.g. AWS, Azure, On-Prem)."],
                    ["Server Details", "Optional", "Additional server or environment details."],
                    ["Signed Waiver Form", "Optional", "Whether waiver form is signed (e.g. Yes / No)."],
                    ["L1 Support Applicable", "Optional", "Whether L1 support applies (e.g. Yes / No)."],
                    ["L1 Support Hours", "Optional", "Allocated L1 support hours."],
                    ["L1 Support Used Hours", "Optional", "Used L1 support hours."],
                    ["", "", ""],
                    ["General Notes", "Info", "1. Keep customer data on the first sheet ('Customers') and do not remove the header row."],
                    ["", "Info", "2. Replace or remove the static sample rows before importing your actual customers."],
                    ["", "Info", "3. Supported file formats: .xlsx, .xls"],
                ];
                instructions.forEach((row) => instructionSheet.addRow(row));
                instructionSheet.getColumn(1).width = 24;
                instructionSheet.getColumn(2).width = 16;
                instructionSheet.getColumn(3).width = 75;
                res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
                res.setHeader("Content-Disposition", "attachment; filename=customer_import_sample.xlsx");
                yield workbook.xlsx.write(res);
                res.end();
            }
            catch (error) {
                console.error("Error generating customer import sample:", error);
                res.status(500).json({
                    success: false,
                    error: error.message || "Internal Server Error",
                });
            }
        });
    },
};
