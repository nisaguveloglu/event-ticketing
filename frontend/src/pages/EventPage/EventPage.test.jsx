import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import EventPage from "./EventPage";
import * as api from "../../services/seatApi";
import { getTicket, requestOrderEmail } from "../../services/ticketApi";
import { connectSeatSocket } from "../../websocket/seatSocket";

vi.mock("../../services/seatApi");
vi.mock("../../websocket/seatSocket");
vi.mock("../../services/ticketApi", () => ({
  getTicket: vi.fn(),
  orderPdfUrl: (id) => `/orders/${id}/tickets.pdf`,
  requestOrderEmail: vi.fn(),
  getTicketQrUrl: (code) => `/tickets/${code}/qr`,
}));

it("offers a retry when inventory fails and renders seats after recovery", async () => {
  api.getEvents.mockResolvedValue([{ id: 4, name: "Opening night", sales_open: true }]);
  api.getSeats.mockRejectedValueOnce(new Error("Inventory unavailable")).mockResolvedValue({
    event_id: 4,
    version: 1,
    seats: [{ id: 1, row: "A", number: 1, status: "AVAILABLE" }],
  });
  api.ensureGuestSession.mockResolvedValue();
  api.getReservation.mockResolvedValue(null);
  connectSeatSocket.mockReturnValue(() => {});

  render(<EventPage />);
  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load seats.");
  expect(screen.queryByText("No seats are available for this event.")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Retry seats" }));

  expect(await screen.findByRole("button", { name: "A1, Available" })).toBeEnabled();
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
});

it("creates and updates a reservation, then retries checkout with the same key", async () => {
  const seats = [
    { id: 1, row: "A", number: 1, status: "AVAILABLE" },
    { id: 2, row: "A", number: 2, status: "AVAILABLE" },
  ];
  const held = { id: 6, expires_at: new Date(Date.now() + 60_000).toISOString() };
  const ticket = {
    id: 10, ticket_code: "confirmed-code", event_name: "Opening night",
    event_starts_at: "2026-12-01T18:00:00Z", hall_name: "Main hall",
    seat_row: "A", seat_number: 1,
  };
  api.getEvents.mockResolvedValue([{ id: 4, name: "Opening night", sales_open: true }]);
  api.getSeats.mockResolvedValue({ event_id: 4, version: 1, seats });
  api.ensureGuestSession.mockResolvedValue();
  api.getReservation.mockResolvedValue(null);
  api.saveReservation
    .mockResolvedValueOnce({ ...held, seat_ids: [1] })
    .mockResolvedValueOnce({ ...held, seat_ids: [1, 2] });
  api.purchaseReservation
    .mockRejectedValueOnce(new Error("Connection interrupted"))
    .mockResolvedValueOnce({ id: 9, tickets: [{ ticket_code: ticket.ticket_code }] });
  getTicket.mockResolvedValue(ticket);
  requestOrderEmail.mockResolvedValue({ status: "PENDING" });
  connectSeatSocket.mockReturnValue(() => {});

  render(<EventPage />);
  fireEvent.click(await screen.findByRole("button", { name: "A1, Available" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "A2, Available" })).toBeEnabled());
  expect(api.saveReservation).toHaveBeenNthCalledWith(1, 4, undefined, [1]);
  fireEvent.click(screen.getByRole("button", { name: "A2, Available" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "Confirm purchase" })).toBeEnabled());
  expect(api.saveReservation).toHaveBeenNthCalledWith(2, 4, 6, [1, 2]);

  const { onSnapshot } = connectSeatSocket.mock.lastCall[0];
  act(() => {
    onSnapshot({ event_id: 4, version: 2, seats: seats.map((seat) => ({ ...seat, status: "LOCKED" })) });
  });
  expect(screen.getByRole("button", { name: "A2, Selected by you" })).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(screen.getByRole("button", { name: "Confirm purchase" }));
  expect(await screen.findByRole("alert")).toHaveTextContent("Connection interrupted");
  const retry = await screen.findByRole("button", { name: "Retry purchase" });
  await waitFor(() => expect(retry).toBeEnabled());
  fireEvent.click(retry);
  expect(await screen.findByAltText("QR code for ticket confirmed-code")).toBeInTheDocument();
  expect(api.purchaseReservation.mock.calls[0]).toEqual(api.purchaseReservation.mock.calls[1]);
  expect(screen.getByRole("link", { name: "Download ticket PDF" }))
    .toHaveAttribute("href", "/orders/9/tickets.pdf");
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "buyer@example.test" } });
  fireEvent.click(screen.getByRole("button", { name: "Email tickets" }));
  expect(await screen.findByText("Ticket email queued.")).toBeInTheDocument();
  expect(requestOrderEmail).toHaveBeenCalledWith(9, "buyer@example.test");
});
