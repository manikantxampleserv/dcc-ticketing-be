import { Server as SocketIOServer } from "socket.io";
import { hasSpamTag } from "./ticketTags";

let ioInstance: SocketIOServer | null = null;

export function setSocketIO(io: SocketIOServer): void {
  ioInstance = io;
}

export function getSocketIO(): SocketIOServer | null {
  return ioInstance;
}

export function emitTicketCreated(ticket: any): void {
  if (!ioInstance || !ticket) return;

  const customerName =
    ticket.customer_name ||
    `${ticket.customers?.first_name || ""} ${ticket.customers?.last_name || ""}`.trim();

  ioInstance.emit("ticket:created", {
    id: Number(ticket.id),
    ticket_number: ticket.ticket_number,
    subject: ticket.subject || "New Ticket",
    customer_name: customerName || "",
    customer_email: ticket.customer_email || ticket.customers?.email || "",
    source: ticket.source || "Email",
    status: ticket.status || "Open",
    tags: ticket.tags || null,
    is_spam:
      hasSpamTag(ticket.tags) ||
      String(ticket.status || "").trim().toLowerCase() === "spam",
    created_at: ticket.created_at || new Date().toISOString(),
  });
}

export function emitTicketUpdated(ticketOrId: any, type: string = "updated"): void {
  if (!ioInstance || !ticketOrId) return;

  const id =
    typeof ticketOrId === "number" || typeof ticketOrId === "string"
      ? Number(ticketOrId)
      : Number(ticketOrId.id);

  if (!id || Number.isNaN(id)) return;

  ioInstance.emit("ticket:updated", {
    id,
    ticket_number:
      typeof ticketOrId === "object" ? ticketOrId?.ticket_number : undefined,
    type,
    updated_at: new Date().toISOString(),
  });
}

