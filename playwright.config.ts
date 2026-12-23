// E2E: headless Chromium against e2e/harness (the plugin's real server on bb's fake host). No windows on screen.
import { defineConfig } from "@playwright/test";

const PORT = Number(process.env.E2E_PORT ?? 5201);

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: [["list"]],
  timeout: 20_000,
  use: { baseURL: `http://127.0.0.1:${PORT}`, headless: true, locale: "en-US", viewport: { width: 1280, height: 800 }, trace: "retain-on-failure" },
  webServer: {
    command: `vite --config e2e/vite.config.ts --port ${PORT} --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
