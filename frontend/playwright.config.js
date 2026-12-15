import { defineConfig } from "@playwright/test";

const port = process.env.E2E_SEEDED_INVENTORY === "1" ? 5173 : 4176;
const runningServer = process.env.E2E_BASE_URL;
const baseURL = runningServer || `http://localhost:${port}`;

export default defineConfig({
  testDir: "./e2e",
  globalTimeout: 90_000,
  use: { baseURL, browserName: "chromium" },
  webServer: runningServer ? undefined : {
    command: `node ./node_modules/vite/bin/vite.js --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 20_000,
  },
  outputDir: "node_modules/.cache/playwright",
});
