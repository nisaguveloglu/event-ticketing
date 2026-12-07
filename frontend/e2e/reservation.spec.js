import { expect, test } from "@playwright/test";

const reservationTest = process.env.E2E_SEEDED_INVENTORY === "1" ? test : test.skip;
reservationTest("an independent browser sees a draft become locked and then available", async ({ browser, baseURL }) => {
  const buyer = await browser.newContext({ baseURL });
  const observer = await browser.newContext({ baseURL });
  const first = await buyer.newPage();
  const second = await observer.newPage();

  try {
    await Promise.all([first.goto("/"), second.goto("/")]);
    await Promise.all([first, second].map((page) =>
      page.getByLabel("Event", { exact: true }).selectOption({ label: "Opening Night Concert" })));
    const seat = (page, code, status) =>
      page.getByRole("button", { name: new RegExp(`^${code}, ${status}(,|$)`) });
    await seat(first, "A1", "Available").click();
    await seat(first, "A2", "Available").click();
    await expect(seat(second, "A1", "Available")).toBeEnabled();

    await first.getByRole("button", { name: "Reserve seats" }).click();
    await expect(first.getByRole("timer")).toBeVisible();
    await expect(seat(second, "A1", "Locked")).toBeDisabled();
    await expect(seat(second, "A2", "Locked")).toBeDisabled();

    await first.getByRole("button", { name: "Clear selection" }).click();
    await expect(seat(second, "A1", "Available")).toBeEnabled();
    await expect(seat(second, "A2", "Available")).toBeEnabled();
  } finally {
    const clear = first.getByRole("button", { name: "Clear selection" });
    if (await clear.isEnabled({ timeout: 1000 }).catch(() => false)) {
      await clear.click({ timeout: 2000 }).catch(() => {});
    }
    await Promise.all([buyer.close(), observer.close()]);
  }
});

test("the staff check-in page opens with manual entry", async ({ page }) => {
  await page.goto("/staff/check-in");
  await expect(page.getByRole("heading", { name: "Staff check-in" })).toBeVisible();
  await expect(page.getByLabel("Ticket code")).toBeVisible();
});
