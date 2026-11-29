import { API_BASE_URL } from "../config";
import { request } from "./http";

const eventUrl = (eventId) => `${API_BASE_URL}/events/${eventId}`;
const reservationUrl = (eventId, id) => `${eventUrl(eventId)}/reservations/${id}`;

let sessionRequest;

export function ensureGuestSession() {
  sessionRequest ??= request(`${API_BASE_URL}/guest-sessions/current`).catch((error) => {
    if (error.status !== 401) throw error;
    return request(`${API_BASE_URL}/guest-sessions`, { method: "POST" });
  }).finally(() => {
    sessionRequest = undefined;
  });
  return sessionRequest;
}

export const getEvents = () => request(`${API_BASE_URL}/events`);
export const getSeats = (eventId) => request(`${eventUrl(eventId)}/seats`);
export const getReservation = (eventId) => request(reservationUrl(eventId, "current"));

export function saveReservation(eventId, id, seatIds) {
  if (seatIds.length === 0) {
    return request(reservationUrl(eventId, id), { method: "DELETE" }).then(() => null);
  }
  return request(id ? reservationUrl(eventId, id) : `${eventUrl(eventId)}/reservations`, {
    method: id ? "PATCH" : "POST",
    body: JSON.stringify({ seat_ids: seatIds }),
  });
}

export function purchaseReservation(eventId, id, key) {
  return request(`${reservationUrl(eventId, id)}/purchase`, {
    method: "POST",
    headers: { "Idempotency-Key": key },
  });
}
