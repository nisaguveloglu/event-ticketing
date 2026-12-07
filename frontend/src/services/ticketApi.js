import { API_BASE_URL } from "../config";
import { request } from "./http";

export function getTicket(ticketCode) {
  return request(`${API_BASE_URL}/tickets/${encodeURIComponent(ticketCode)}`);
}

export function getTicketQrUrl(ticketCode) {
  return `${API_BASE_URL}/tickets/${encodeURIComponent(ticketCode)}/qr`;
}

export const orderPdfUrl = (orderId) => `${API_BASE_URL}/orders/${orderId}/tickets.pdf`;

export function requestOrderEmail(orderId, email) {
  return request(`${API_BASE_URL}/orders/${orderId}/email-deliveries`, {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export function getOrderEmailDeliveries(orderId, signal) {
  return request(`${API_BASE_URL}/orders/${orderId}/email-deliveries`, { signal, cache: "no-store" });
}
