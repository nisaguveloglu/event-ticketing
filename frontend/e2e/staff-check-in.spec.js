import { expect, test } from "@playwright/test";

const staffTest = process.env.E2E_STAFF_CHECK_IN === "1" ? test : test.skip;

staffTest("a scanned demo ticket is accepted once and rejected on repeat", async ({ browser, baseURL }) => {
  const staffToken = process.env.E2E_STAFF_TOKEN;
  expect(Boolean(staffToken), "A test-only staff credential must be configured").toBe(true);
  const buyerContext = await browser.newContext({ baseURL });
  const staffContext = await browser.newContext({ baseURL });

  try {
    const buyer = await buyerContext.newPage();
    await buyer.goto("/");
    const eventSelect = buyer.getByLabel("Event", { exact: true });
    await eventSelect.selectOption({ label: "Opening Night Concert" });
    const eventId = await eventSelect.inputValue();
    const otherEventId = await eventSelect.getByRole("option", { name: "Symphony Gala Night" }).getAttribute("value");
    await buyer.getByRole("button", { name: /^A1, Available(,|$)/ }).click();
    await buyer.getByRole("button", { name: /^A2, Available(,|$)/ }).click();
    await buyer.getByRole("button", { name: "Reserve seats", exact: true }).click();
    await expect(buyer.getByText("Simulated purchase. No payment will be collected.")).toBeVisible();
    await buyer.getByRole("button", { name: "Confirm purchase", exact: true }).click();

    const qr = buyer.getByRole("img", { name: /^QR code for ticket / }).first();
    await expect(qr).toBeVisible();
    const qrPath = await qr.getAttribute("src");
    const qrResponse = await buyerContext.request.get(qrPath);
    expect(qrResponse.ok()).toBe(true);
    expect(qrResponse.headers()["content-type"]).toContain("image/png");
    const pdfPath = await buyer.getByRole("link", { name: "Download ticket PDF" }).getAttribute("href");
    const pdfResponse = await buyerContext.request.get(pdfPath);
    expect(pdfResponse.ok()).toBe(true);
    expect(pdfResponse.headers()["content-type"]).toContain("application/pdf");

    const staff = await staffContext.newPage();
    await staff.addInitScript((imageUrl) => {
      Object.defineProperty(navigator.mediaDevices, "getUserMedia", {
        configurable: true,
        async value() {
          const canvas = document.createElement("canvas");
          canvas.width = canvas.height = 480;
          const context = canvas.getContext("2d");
          const image = new Image();
          image.src = imageUrl;
          await image.decode();
          const stream = canvas.captureStream(12);
          const track = stream.getVideoTracks()[0];
          const draw = () => {
            context.fillStyle = "white";
            context.fillRect(0, 0, 480, 480);
            context.imageSmoothingEnabled = false;
            context.drawImage(image, 48, 48, 384, 384);
          };
          draw();
          const timer = setInterval(() => {
            if (track.readyState === "ended") clearInterval(timer);
            else draw();
          }, 80);
          return stream;
        },
      });
    }, qrPath);

    await staff.goto("/staff/check-in");
    await staff.getByLabel("Staff credential").fill(staffToken);
    await staff.getByRole("combobox", { name: "Event", exact: true }).selectOption(otherEventId);
    await staff.getByRole("button", { name: "Scan QR code" }).click();
    await expect(staff.getByText("Code scanned.", { exact: false })).toBeVisible();
    const ticketCode = (await qr.getAttribute("alt")).replace("QR code for ticket ", "");
    await expect(staff.getByLabel("Ticket code")).toHaveValue(ticketCode);

    const checkButton = staff.getByRole("button", { name: "Check ticket", exact: true });
    await checkButton.click();
    await expect(staff.getByText("This ticket is for a different event.")).toBeVisible();
    await staff.getByRole("combobox", { name: "Event", exact: true }).selectOption(eventId);
    await checkButton.click();
    await expect(staff.getByText("Ticket accepted.")).toBeVisible();
    await checkButton.click();
    await expect(staff.getByText("This ticket has already been used.")).toBeVisible();
  } finally {
    await Promise.all([buyerContext.close(), staffContext.close()]);
  }
});
