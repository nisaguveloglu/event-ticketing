import { expect, test } from "@playwright/test";

const emailTest = process.env.E2E_EMAIL_DELIVERY === "1" ? test : test.skip;

emailTest("tracks real API email delivery to sent and failed", async ({ page }) => {
  test.setTimeout(80_000);
  await page.goto("/");
  await page.getByLabel("Event", { exact: true }).selectOption({ label: "Opening Night Concert" });
  await page.getByRole("button", { name: /^A1, Available(,|$)/ }).click();
  await page.getByRole("button", { name: /^A2, Available(,|$)/ }).click();
  await page.getByRole("button", { name: "Reserve seats", exact: true }).click();
  await page.getByRole("button", { name: "Confirm purchase", exact: true }).click();

  const address = page.getByLabel("Email address");
  const send = page.getByRole("button", { name: "Email tickets" });
  await address.fill("accept@example.test");
  await send.click();
  await expect(page.getByText("Ticket email queued.", { exact: true })).toBeVisible();
  await expect(page.getByText("Ticket email sent.", { exact: true })).toBeVisible({ timeout: 15_000 });

  await address.fill("reject@example.test");
  await send.click();
  await expect(page.getByText("Ticket email queued.", { exact: true })).toBeVisible();
  await expect(page.getByText("Ticket email could not be sent.", { exact: false }))
    .toBeVisible({ timeout: 60_000 });
});
