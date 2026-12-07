import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import StaffCheckIn from "./StaffCheckIn";
import { getEvents } from "../services/seatApi";

vi.mock("../services/seatApi", () => ({ getEvents: vi.fn() }));
beforeEach(() => getEvents.mockResolvedValue([{ id: 4, name: "Opening Night Concert" }]));

vi.mock("jsqr", () => ({ default: vi.fn(() => ({ data: "TKT-456" })) }));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  [200, { result: "ACCEPTED" }, "Ticket accepted."],
  [409, { error: { code: "TICKET_ALREADY_USED" } }, "This ticket has already been used."],
  [409, { error: { code: "WRONG_EVENT" } }, "This ticket is for a different event."],
  [404, { error: { code: "TICKET_NOT_FOUND" } }, "No ticket matches this code."],
  [401, {}, "The staff credential was rejected."],
])("shows the check-in outcome for response %s", async (status, body, message) => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status }));
  vi.stubGlobal("fetch", fetchMock);
  render(<StaffCheckIn />);
  await screen.findByRole("option", { name: "Opening Night Concert" });
  fireEvent.change(screen.getByLabelText("Event"), { target: { value: "4" } });
  fireEvent.change(screen.getByLabelText("Staff credential"), { target: { value: "test-only" } });
  fireEvent.change(screen.getByLabelText("Ticket code"), { target: { value: "TKT-123" } });
  fireEvent.click(screen.getByRole("button", { name: "Check ticket" }));
  expect(await screen.findByRole("status")).toHaveTextContent(message);
  expect(fetchMock).toHaveBeenCalledWith("/check-ins", expect.objectContaining({
    method: "POST",
    credentials: "omit",
    headers: expect.objectContaining({ Authorization: "Bearer test-only" }),
    body: JSON.stringify({ event_id: 4, ticket_code: "TKT-123" }),
  }));
});

it("fills the code from the camera and stops the stream before confirmation", async () => {
  const stop = vi.fn();
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop }] });
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("navigator", Object.create(navigator, { mediaDevices: { value: { getUserMedia } } }));
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(2);
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(640);
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(480);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage: vi.fn(),
    getImageData: () => ({ data: new Uint8ClampedArray(640 * 480 * 4) }),
  });
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  render(<StaffCheckIn />);
  fireEvent.click(screen.getByRole("button", { name: "Scan QR code" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Code scanned");
  expect(screen.getByLabelText("Ticket code")).toHaveValue("TKT-456");
  expect(stop).toHaveBeenCalledOnce();
  expect(fetchMock).not.toHaveBeenCalled();
});
