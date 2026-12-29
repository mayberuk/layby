import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: ["shots.spec.ts", "update.spec.ts"],
  outputDir: "../test-results",
  reporter: "list",
  workers: 1,
  timeout: 150_000,
});
