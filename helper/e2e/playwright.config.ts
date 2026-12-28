import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  outputDir: "../test-results",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  reporter: "list",
  // `open -a` reaches whichever copy of the app is running.
  workers: process.platform === "darwin" ? 1 : 4,
});
