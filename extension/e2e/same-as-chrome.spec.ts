import type { Page } from "@playwright/test";
import { chromeChecks } from "../src/testing/chrome-checks.ts";
import { pretendChrome } from "../src/testing/pretend-chrome.ts";
import { expect, stopBackground, test } from "./extension.ts";

const expected = Object.fromEntries(chromeChecks.map((check) => [check.name, check.expected]));

async function resultsOf(run: (check: (typeof chromeChecks)[number]) => Promise<unknown>) {
  const results: Record<string, unknown> = {};
  for (const check of chromeChecks) {
    results[check.name] = await run(check).catch((error: unknown) => String(error));
  }
  return results;
}

test("real Chrome answers every shared check as expected", { tag: "@smoke" }, async ({ panel }) => {
  expect(await resultsOf((check) => panel.evaluate(check.run))).toEqual(expected);
});

test("the pretend Chrome answers every shared check as expected", async () => {
  const pretend = pretendChrome({ windows: [[{ url: "https://acme.example/" }]] });
  try {
    expect(await resultsOf((check) => check.run())).toEqual(expected);
  } finally {
    pretend.remove();
  }
});

const isBackgroundRunning = (panel: Page) =>
  panel.evaluate(async () => {
    const running = await chrome.runtime.getContexts({
      contextTypes: [chrome.runtime.ContextType.BACKGROUND],
    });
    return running.length > 0;
  });

test("the background code can be stopped while a page stays open", async ({ panel }) => {
  await expect.poll(() => isBackgroundRunning(panel)).toBe(true);
  await stopBackground(panel);
  expect(await isBackgroundRunning(panel)).toBe(false);
});

for (const how of ["normal", "kill"] as const) {
  test(`an installed copy keeps its profile after a ${how} quit`, async ({ installed }) => {
    const before = await installed.panel();
    await before.evaluate((kept) => chrome.storage.local.set({ kept }), how);
    await installed.quit(how);
    await installed.start({ restore: false });

    const after = await installed.panel();
    expect(after.url()).toBe(`${installed.origin}/rules.html`);
    expect(await after.evaluate(() => chrome.storage.local.get("kept"))).toEqual({ kept: how });
  });
}

test("an installed copy can bring back the tabs that were open", async ({ installed }) => {
  const icons = (panel: Page) =>
    panel.evaluate(async () => {
      const tabs = await chrome.tabs.query({ url: "chrome-extension://*/icon/*" });
      return tabs.map((tab) => [new URL(tab.pendingUrl ?? tab.url ?? "").search, tab.pinned]);
    });
  const before = await installed.panel();
  await before.evaluate(async () => {
    const icon = chrome.runtime.getURL("icon/16.png");
    await chrome.tabs.create({ url: `${icon}?pinned`, active: false, pinned: true });
    await chrome.tabs.create({ url: `${icon}?plain`, active: false });
  });
  const both = [
    ["?pinned", true],
    ["?plain", false],
  ];
  await expect.poll(() => icons(before)).toEqual(both);

  await installed.quit("normal");
  await installed.start({ restore: true });
  const after = await installed.panel();
  await expect.poll(() => icons(after)).toEqual(both);
});
