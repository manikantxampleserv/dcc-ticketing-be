"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.setSocketIO = setSocketIO;
exports.getSocketIO = getSocketIO;
exports.emitTicketCreated = emitTicketCreated;
exports.emitTicketUpdated = emitTicketUpdated;
const ticketTags_1 = require("./ticketTags");
let ioInstance = null;
function setSocketIO(io) {
    ioInstance = io;
}
function getSocketIO() {
    return ioInstance;
}
function emitTicketCreated(ticket) {
    var _a, _b, _c;
    if (!ioInstance || !ticket)
        return;
    const customerName = ticket.customer_name ||
        `${((_a = ticket.customers) === null || _a === void 0 ? void 0 : _a.first_name) || ""} ${((_b = ticket.customers) === null || _b === void 0 ? void 0 : _b.last_name) || ""}`.trim();
    ioInstance.emit("ticket:created", {
        id: Number(ticket.id),
        ticket_number: ticket.ticket_number,
        subject: ticket.subject || "New Ticket",
        customer_name: customerName || "",
        customer_email: ticket.customer_email || ((_c = ticket.customers) === null || _c === void 0 ? void 0 : _c.email) || "",
        source: ticket.source || "Email",
        status: ticket.status || "Open",
        tags: ticket.tags || null,
        is_spam: (0, ticketTags_1.hasSpamTag)(ticket.tags) ||
            String(ticket.status || "").trim().toLowerCase() === "spam",
        created_at: ticket.created_at || new Date().toISOString(),
    });
}
function emitTicketUpdated(ticketOrId, type = "updated") {
    if (!ioInstance || !ticketOrId)
        return;
    const id = typeof ticketOrId === "number" || typeof ticketOrId === "string"
        ? Number(ticketOrId)
        : Number(ticketOrId.id);
    if (!id || Number.isNaN(id))
        return;
    ioInstance.emit("ticket:updated", {
        id,
        ticket_number: typeof ticketOrId === "object" ? ticketOrId === null || ticketOrId === void 0 ? void 0 : ticketOrId.ticket_number : undefined,
        type,
        updated_at: new Date().toISOString(),
    });
}
