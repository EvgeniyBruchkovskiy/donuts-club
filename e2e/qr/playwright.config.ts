import { defineConfig, devices } from "@playwright/test";

/** The QR menu against the real handlers with a fake Poster (e2e/qr/mockApi.ts) — no Firebase, no Poster. */
const PORT = 5175;

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  timeout: 60_000,
  reporter: "list",
  use: { ...devices["iPhone 13"], browserName: "chromium", baseURL: `http://localhost:${PORT}` },
  webServer: {
    command: `npm --prefix ../../web run dev -- --port ${PORT} --strictPort`,
    env: { QR_MOCK: "1", QR_MOCK_ORIGIN: `http://localhost:${PORT}` },
    url: `http://localhost:${PORT}/menu`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
