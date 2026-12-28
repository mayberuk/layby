import { chromium, test as base, type BrowserContext } from "@playwright/test";
import { fileURLToPath } from "node:url";

const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));

export const test = base.extend<{ context: BrowserContext; origin: string }>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [`--disable-extensions-except=${build}`, `--load-extension=${build}`],
    });
    await use(context);
    await context.close();
  },
  origin: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await use(`chrome-extension://${new URL(worker.url()).host}`);
  },
});

export { expect } from "@playwright/test";
