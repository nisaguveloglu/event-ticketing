import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import OrderDelivery from "./OrderDelivery";
import { getOrderEmailDeliveries, requestOrderEmail } from "../../services/ticketApi";

vi.mock("../../services/ticketApi", () => ({
  getOrderEmailDeliveries: vi.fn(),
  requestOrderEmail: vi.fn(),
  orderPdfUrl: (id) => `/orders/${id}/tickets.pdf`,
}));

afterEach(() => {
  vi.useRealTimers();
  vi.resetAllMocks();
});

async function queueEmail() {
  requestOrderEmail.mockResolvedValue({ delivery_id: 5, status: "PENDING" });
  render(<OrderDelivery orderId={12} />);
  fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "buyer@example.test" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Email tickets" })));
  expect(screen.getByRole("status")).toHaveTextContent("Ticket email queued.");
}

it.each([
  ["SENT", "Ticket email sent."],
  ["FAILED", "Ticket email could not be sent."],
])("tracks the queued delivery until it is %s", async (status, message) => {
  vi.useFakeTimers();
  getOrderEmailDeliveries
    .mockResolvedValueOnce({ items: [{ delivery_id: 5, status: "PENDING" }] })
    .mockResolvedValue({ items: [{ delivery_id: 8, status: "PENDING" }, { delivery_id: 5, status }] });
  await queueEmail();
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByRole("status")).toHaveTextContent("Ticket email queued.");
  await act(async () => vi.advanceTimersByTimeAsync(3000));
  expect(screen.getByRole("status")).toHaveTextContent(message);
  expect(getOrderEmailDeliveries).toHaveBeenCalledWith(12, expect.any(AbortSignal));
  await act(async () => vi.advanceTimersByTimeAsync(10000));
  expect(getOrderEmailDeliveries).toHaveBeenCalledTimes(2);
});

it("retries a failed status check without sending the email again", async () => {
  vi.useFakeTimers();
  getOrderEmailDeliveries.mockRejectedValueOnce(new Error("Network error"))
    .mockResolvedValue({ items: [{ delivery_id: 5, status: "SENT" }] });
  await queueEmail();
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByText("Email status could not be checked.")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Retry status check" }));
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(screen.getByRole("status")).toHaveTextContent("Ticket email sent.");
  expect(requestOrderEmail).toHaveBeenCalledTimes(1);
});
