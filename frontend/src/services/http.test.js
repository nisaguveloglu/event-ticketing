import { expect, it, vi } from "vitest";
import { request } from "./http";

it("preserves the email cooldown message and HTTP status", async () => {
  const message = "Please wait 60 seconds before requesting another email for this order.";
  vi.stubGlobal("fetch", async () => Response.json(
    { error: { code: "RATE_LIMITED", message } },
    { status: 429 },
  ));
  try {
    await expect(request("/orders/1/email-deliveries", { method: "POST" }))
      .rejects.toMatchObject({ status: 429, message });
  } finally {
    vi.unstubAllGlobals();
  }
});
