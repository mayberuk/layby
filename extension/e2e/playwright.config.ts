import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  outputDir: "../test-results",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  workers: 4,
  webServer: {
    command: "vite screens --port 5179",
    cwd: "..",
    url: "http://127.0.0.1:5179/tabs",
    // A server already running could be showing other code.
    reuseExistingServer: false,
  },
});
