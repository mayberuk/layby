import { chromium, expect, type Page, test as base } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { idFromKey } from "./extension";

const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));
const helper = fileURLToPath(new URL("../../helper/dist/layby-helper", import.meta.url));

const WEBSITES = { origins: ["http://*/*", "https://*/*"] };

type Chromes = { asked: { wanted: unknown; inClick: boolean }[]; grants: boolean };

/**
 * Stands in for Chrome's question about websites, which no test can answer. It runs in the page,
 * before the page's own code.
 */
function pretendQuestion(): void {
  let isGranted = false;
  const listeners = new Set<() => void>();
  const chromes: Chromes = { asked: [], grants: false };
  Object.assign(window, { chromes });
  Object.assign(chrome.permissions, {
    contains: () => Promise.resolve(isGranted),
    request(wanted: unknown) {
      chromes.asked.push({ wanted, inClick: navigator.userActivation.isActive });
      isGranted = chromes.grants;
      if (isGranted) for (const listener of listeners) listener();
      return Promise.resolve(isGranted);
    },
  });
  Object.assign(chrome.permissions.onAdded, {
    addListener: (listener: () => void) => listeners.add(listener),
    removeListener: (listener: () => void) => listeners.delete(listener),
  });
}

const asked = (page: Page) =>
  page.evaluate(() => (window as unknown as { chromes: Chromes }).chromes.asked);
const grantNext = (page: Page) =>
  page.evaluate(() => void ((window as unknown as { chromes: Chromes }).chromes.grants = true));

async function send(page: Page, message: object): Promise<void> {
  const answer = await page.evaluate(
    (sent) => chrome.runtime.sendMessage<object, unknown>(sent),
    message,
  );
  expect(answer).toMatchObject({ ok: true });
}

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const explanation = (page: Page) =>
  page.getByRole("group", { name: "Chrome will ask about all your websites" });
const offer = (page: Page) => button(page, "Show a card on the page instead");
const linkRule = (page: Page) => page.locator('[data-links] [data-rule="acme"]');

/** The Rules page with one link rule, links off, and a helper that isn't installed yet. */
const test = base.extend<{ rules: { page: Page; installHelper: () => void } }>({
  rules: async ({}, use) => {
    const folder = await mkdtemp(join(tmpdir(), "layby-"));
    const context = await chromium.launchPersistentContext(folder, {
      channel: "chromium",
      args: [`--disable-extensions-except=${build}`, `--load-extension=${build}`],
    });
    try {
      if (!context.serviceWorkers()[0]) await context.waitForEvent("serviceworker");
      const page = await context.newPage();
      await page.addInitScript(pretendQuestion);
      await page.goto(`chrome-extension://${await idFromKey(build)}/rules.html`);
      const rule = {
        id: "acme",
        when: "link",
        any: false,
        conditions: [{ look: "site", value: "acme.example" }],
        then: { profile: "home" },
      };
      await send(page, { do: "edit", edit: { type: "save-rule", rule } });
      await use({
        page,
        installHelper: () =>
          void execFileSync(helper, ["install", "--browser-folder", folder], { stdio: "ignore" }),
      });
    } finally {
      await context.close();
      await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    }
  },
});

test(
  "Chrome's question comes after the helper and Layby's explanation, and a refusal keeps links on",
  { tag: "@smoke" },
  async ({ rules: { page, installHelper } }) => {
    await button(page, "Turn on").press("Enter");
    await expect(page.getByRole("heading", { name: "First, install the helper" })).toBeVisible();
    await expect(explanation(page)).toHaveCount(0);

    installHelper();
    await button(page, "Check now").press("Enter");
    await expect(explanation(page)).toBeFocused();
    await expect(explanation(page)).toContainText("Read and change all your data on all websites");
    await expect(button(page, "Turn off")).toHaveCount(0);
    expect(await asked(page)).toEqual([]);

    await button(page, "Continue to Chrome’s question").press("Enter");
    await expect(button(page, "Turn off")).toBeVisible();
    await expect(linkRule(page)).toBeVisible();
    await expect(offer(page)).toBeVisible();
    await expect(explanation(page)).toHaveCount(0);
    expect(await asked(page)).toEqual([{ wanted: WEBSITES, inClick: true }]);

    await offer(page).press("Enter");
    await expect(explanation(page)).toBeFocused();
    await expect(button(page, "Turn on without the card")).toHaveCount(0);
    expect(await asked(page)).toHaveLength(1);

    await grantNext(page);
    await button(page, "Continue to Chrome’s question").press("Enter");
    await expect(explanation(page)).toHaveCount(0);
    await expect(offer(page)).toHaveCount(0);
    await expect(linkRule(page)).toBeVisible();
    expect(await asked(page)).toHaveLength(2);
  },
);

test("Cancel leaves links off, and links can go on without the card", async ({
  rules: { page, installHelper },
}) => {
  installHelper();
  await button(page, "Turn on").press("Enter");
  // The page may have asked the helper before it was installed.
  await expect(button(page, "Check now").or(explanation(page))).toBeVisible();
  if (await button(page, "Check now").isVisible()) await button(page, "Check now").press("Enter");

  await button(page, "Cancel").press("Enter");
  await expect(button(page, "Turn on")).toBeVisible();
  await expect(explanation(page)).toHaveCount(0);
  await expect(offer(page)).toHaveCount(0);

  await button(page, "Turn on").press("Enter");
  await button(page, "Turn on without the card").press("Enter");
  await expect(button(page, "Turn off")).toBeVisible();
  await expect(linkRule(page)).toBeVisible();
  await expect(offer(page)).toBeVisible();
  expect(await asked(page)).toEqual([]);
});

for (const on of [false, true]) {
  test(`the Move link opens helper setup with links ${on ? "on" : "off"}`, async ({
    rules: { page },
  }) => {
    if (on) await send(page, { do: "links", on });

    await page.goto(`${page.url()}#helper`);

    await expect(page.getByRole("heading", { name: "First, install the helper" })).toBeVisible();
    await expect(button(page, "Check now")).toBeVisible();
    expect(await asked(page)).toEqual([]);
  });
}

test("links already on without access offer the card", async ({ rules: { page } }) => {
  await send(page, { do: "links", on: true });
  await page.reload();

  await expect(offer(page)).toBeVisible();
  await expect(linkRule(page)).toBeVisible();
  await expect(explanation(page)).toHaveCount(0);

  await offer(page).press("Enter");
  await expect(explanation(page)).toBeFocused();
  await button(page, "Cancel").press("Enter");
  await expect(offer(page)).toBeVisible();
  await expect(button(page, "Turn off")).toBeVisible();
  expect(await asked(page)).toEqual([]);
});

test("once Chrome grants access, links go on and aren't explained again", async ({
  rules: { page, installHelper },
}) => {
  installHelper();
  await grantNext(page);
  await button(page, "Turn on").press("Enter");
  // The page may have asked the helper before it was installed.
  await expect(button(page, "Check now").or(explanation(page))).toBeVisible();
  if (await button(page, "Check now").isVisible()) await button(page, "Check now").press("Enter");

  await button(page, "Continue to Chrome’s question").press("Enter");
  await expect(button(page, "Turn off")).toBeVisible();
  await expect(linkRule(page)).toBeVisible();
  await expect(offer(page)).toHaveCount(0);

  await button(page, "Turn off").press("Enter");
  await button(page, "Turn on").press("Enter");
  await expect(button(page, "Turn off")).toBeVisible();
  await expect(explanation(page)).toHaveCount(0);
  await expect(offer(page)).toHaveCount(0);
  expect(await asked(page)).toEqual([{ wanted: WEBSITES, inClick: true }]);
});
