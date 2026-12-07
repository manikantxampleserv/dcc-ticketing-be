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
Object.defineProperty(exports, "__esModule", { value: true });
exports.customerController = void 0;
const client_1 = require("@prisma/client");
const pagination_1 = require("../../utils/pagination");
const express_validator_1 = require("express-validator");
const customerColumns_1 = require("../../utils/customerColumns");
const ticketReport_1 = require("../../utils/ticketReport");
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
                    ? { OR: [{ customer_id: customerId }, { customer_email: customer.email }] }
                    : { customer_id: customerId };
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
                    ? { OR: [{ customer_id: customerId }, { customer_email: customer.email }] }
                    : { customer_id: customerId };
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
};
