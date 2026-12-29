import { type BrowserContext, chromium, type CDPSession, type Locator, type Page } from "@playwright/test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  copies,
  expect,
  loaded,
  notJustStarted,
  openPage,
  otherProfile,
  send,
  test,
  wait,
  welcomePage,
  withTwoProfiles,
} from "./extension.ts";

const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));
const OUT = fileURLToPath(new URL("../shots-out", import.meta.url));
const DAY = 24 * 60 * 60_000;
const REPORT = "http://acme.example/report";
const NOTES = "http://birch.example/notes";

async function shot(page: Page, name: string, of?: Locator) {
  await page.setViewportSize({ width: 1280, height: 800 });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(400);
    const path = join(OUT, `${name}-${scheme}.png`);
    if (of) await of.screenshot({ path });
    else await page.screenshot({ path, fullPage: true });
  }
  console.log(`SHOT ${name}`);
}

const popupOf = (page: Page) => page.locator("[data-popup]");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

// Ready to close.

const LONG_DRAFT =
  "Acme onboarding checklist: accounts, laptops, door badges and the first week for new starters";

for (const hasAccess of [true, false]) {
  test(`ready to close, access ${hasAccess}`, async () => {
    const folder = await mkdtemp(join(tmpdir(), "layby-"));
    await cp(build, folder, { recursive: true });
    if (hasAccess) {
      const file = join(folder, "manifest.json");
      const { optional_host_permissions: websites, ...manifest } = JSON.parse(
        await readFile(file, "utf8"),
      ) as Record<string, unknown>;
      await writeFile(file, JSON.stringify({ ...manifest, host_permissions: websites }));
    }
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`],
    });
    try {
      await context.route("https://*.example/**", (route) => {
        const name = decodeURIComponent(new URL(route.request().url()).search.slice(1));
        const body = `<!doctype html><title>${name}</title><textarea id=box></textarea>`;
        return route.fulfill({ contentType: "text/html", body });
      });
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
      const origin = `chrome-extension://${new URL(worker.url()).host}`;
      await expect.poll(() => welcomePage(context)).toBeDefined();
      await loaded(welcomePage(context)!);
      await welcomePage(context)!.close();
      const names = [LONG_DRAFT, "Home shopping list", "Acme reply to the landlord"];
      const addresses = names.map((name) => `https://acme.example/?${encodeURIComponent(name)}`);
      for (const address of addresses) {
        const page = await context.newPage();
        await page.goto(address);
        await page.locator("#box").click();
        await page.keyboard.type("draft");
      }
      const popup = await context.newPage();
      await popup.goto(`${origin}/popup.html`);
      await popup.bringToFront();
      await loaded(popup);
      await expect
        .poll(() => popup.evaluate(async () => (await chrome.tabs.getCurrent())?.active))
        .toBe(true);
      await popup.evaluate(() => chrome.runtime.sendMessage({ do: "look" }));
      await popup.evaluate(
        async ({ pages, day }) => {
          const longAgo = Date.now() - 30 * day;
          const { settings } = await chrome.storage.local.get<{ settings: object }>("settings");
          const watch = { awakeSince: longAgo, editedAt: longAgo, dueAt: null };
          await chrome.storage.local.set({
            settings: { ...settings, installedAt: longAgo },
            watch,
          });
          const db = await new Promise<IDBDatabase>((resolve) => {
            const request = indexedDB.open("layby");
            request.addEventListener("success", () => resolve(request.result));
          });
          const saving = db.transaction("tabs", "readwrite");
          const tabs = saving.objectStore("tabs");
          const reading = tabs.getAll();
          reading.addEventListener("success", () => {
            for (const tab of reading.result as { url: string }[]) {
              if (pages.includes(tab.url)) tabs.put({ ...tab, lastUsed: Date.now() - 4 * day });
            }
          });
          await new Promise<void>((resolve) =>
            saving.addEventListener("complete", () => resolve()),
          );
          db.close();
        },
        { pages: addresses, day: DAY },
      );
      await popup.evaluate(() => chrome.alarms.create("check", { when: Date.now() }));
      const section = popup.getByRole("region", { name: "Ready to close" });
      await expect(section.locator("[data-row]")).toHaveCount(3);
      await expect(button(popup, "Check for typed text")).toHaveCount(hasAccess ? 0 : 1);
      await shot(
        popup,
        `popup-ready-to-close-${hasAccess ? "with-access" : "without-access"}`,
        popupOf(popup),
      );
      if (!hasAccess) {
        await button(popup, "Check for typed text").press("Enter");
        await expect(
          popup.getByRole("group", { name: "Chrome will ask to read all websites" }),
        ).toBeVisible();
        await shot(popup, "popup-ready-to-close-explain", popupOf(popup));
      }
    } finally {
      await context.close();
      await rm(folder, { recursive: true, force: true });
    }
  });
}

// Move.

test("move view with other profiles", async () => {
  await withTwoProfiles({ hasAccess: false }, async ({ context, first }) => {
    const popup = await openPage(context, first, "popup.html");
    await popup.evaluate((url) => chrome.tabs.create({ url }), REPORT);
    await expect(popup.getByRole("region", { name: "Current tab" })).toContainText("Acme quarterly");
    await button(popup, "Move").press("Enter");
    await expect(popup.locator("[data-row]")).toHaveCount(1);
    await expect(popup.locator("[data-row]")).toContainText("Acme");
    await shot(popup, "popup-move-view-profiles", popupOf(popup));
  });
});

test("move view with no helper", async ({ context, origin }) => {
  await context.route("http://acme.example/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<title>Acme quarterly report: revenue, churn and pipeline review (final draft v3)</title>",
    }),
  );
  const popup = await context.newPage();
  await popup.goto(`${origin}/popup.html`);
  await popup.evaluate((url) => chrome.tabs.create({ url }), REPORT);
  await expect(popup.getByRole("region", { name: "Current tab" })).toContainText("Acme quarterly");
  await button(popup, "Move").press("Enter");
  await expect(popup.getByText("Moving a tab needs Layby’s helper")).toBeVisible();
  await shot(popup, "popup-move-view-no-helper", popupOf(popup));
});

// The card. Its shadow root is closed, so it is read over the debugging connection.

type Node = {
  nodeId: number;
  nodeName: string;
  nodeValue: string;
  children?: Node[];
  shadowRoots?: Node[];
  shadowRootType?: string;
};

const inside = (node: Node): Node[] =>
  [...(node.children ?? []), ...(node.shadowRoots ?? [])].flatMap((each) => [
    each,
    ...inside(each),
  ]);
const textOf = (node: Node): string =>
  node.nodeName === "#text" ? node.nodeValue : (node.children ?? []).map(textOf).join("");

async function inCard<T>(page: Page, read: (nodes: Node[], session: CDPSession) => Promise<T> | T) {
  const session = await page.context().newCDPSession(page);
  try {
    const { root } = await session.send("DOM.getDocument", { depth: -1, pierce: true });
    const shadow = inside(root as Node).find((node) => node.shadowRootType === "closed");
    return await read(shadow ? inside(shadow) : [], session);
  } finally {
    await session.detach();
  }
}

const at = (context: BrowserContext, url: string) =>
  context.pages().find((page) => page.url() === url);

async function cardOn(context: BrowserContext, url: string): Promise<string | null> {
  const page = at(context, url);
  if (!page) return null;
  return inCard(page, (nodes) => {
    const heading = nodes.find((node) => node.nodeName === "H2");
    return heading ? textOf(heading) : null;
  }).catch(() => null);
}

async function middle(page: Page, name: string, text?: string) {
  return inCard(page, async (nodes, session) => {
    const found = nodes.find((node) => node.nodeName === name && (!text || textOf(node) === text))!;
    const { model } = await session.send("DOM.getBoxModel", { nodeId: found.nodeId });
    const [left, top, right, , , bottom] = model.content as number[];
    return [(left! + right!) / 2, (top! + bottom!) / 2] as const;
  });
}

/** The pointer on the card's heading holds its countdown while the pictures are taken. */
async function shotCard(page: Page, name: string) {
  await page.setViewportSize({ width: 1280, height: 800 });
  const [x, y] = await middle(page, "H2");
  await page.mouse.move(x, y);
  await shot(page, name);
}

async function press(page: Page, label: string) {
  const [x, y] = await middle(page, "BUTTON", label);
  await page.mouse.click(x, y);
}

test("wrong profile, every time and rule saved cards", async () => {
  await withTwoProfiles({ hasAccess: true }, async ({ context, first, second, openFromApp }) => {
    await send(first, { do: "links", on: true });
    await notJustStarted(first);
    await notJustStarted(second);
    openFromApp(REPORT);
    await wait.poll(() => cardOn(context, REPORT)).toBe("Wrong profile?");
    await shotCard(at(context, REPORT)!, "card-wrong-profile");
    await press(at(context, REPORT)!, "Move");
    await wait.poll(() => copies(first, REPORT)).toBe(0);
    await wait.poll(() => cardOn(context, REPORT)).toMatch(/^Moved/);
    await shotCard(at(context, REPORT)!, "card-every-time");
    await press(at(context, REPORT)!, "Always");
    await wait.poll(() => cardOn(context, REPORT)).toBe("Rule saved");
    await shotCard(at(context, REPORT)!, "card-rule-saved");
  });
});

test("already open card", async () => {
  await withTwoProfiles({ hasAccess: true }, async ({ context, first, openFromApp }) => {
    await send(first, { do: "links", on: true });
    await notJustStarted(first);
    await first.evaluate((url) => chrome.tabs.create({ url, active: false }), REPORT);
    await wait.poll(() => at(context, REPORT)).toBeDefined();
    await at(context, REPORT)!.waitForLoadState();
    openFromApp(REPORT);
    await wait.poll(() => cardOn(context, REPORT)).toBe("This was already open");
    await shotCard(at(context, REPORT)!, "card-already-open");
  });
});

test("wrong profile question in the popup without access", async () => {
  await withTwoProfiles({ hasAccess: false }, async ({ context, first, openFromApp }) => {
    await send(first, { do: "links", on: true });
    await notJustStarted(first);
    const popup = await openPage(context, first, "popup.html");
    openFromApp(NOTES);
    await wait(popup.getByRole("region", { name: "Wrong profile?" })).toBeVisible();
    await wait(popup.getByRole("region", { name: "Current tab" })).toContainText("Home renovation");
    await shot(popup, "popup-wrong-profile-without-access", popupOf(popup));
  });
});

// Rules page.

test("rules page links step, card offer and suggest button", async () => {
  await withTwoProfiles({ hasAccess: false }, async ({ first }) => {
    const other = (await otherProfile(first, true)).id;
    const rules = [
      {
        id: "home",
        when: "tab",
        any: false,
        conditions: [{ look: "site", value: "home.example" }],
        then: { close: DAY },
      },
      {
        id: "acme",
        when: "link",
        any: false,
        conditions: [{ look: "site", value: "acme.example" }],
        then: { profile: other },
      },
    ];
    for (const rule of rules) await send(first, { do: "edit", edit: { type: "save-rule", rule } });
    await first.bringToFront();
    await first.reload();
    await expect(button(first, "Suggest rules")).toBeVisible();
    await shot(first, "rules-suggest-button");
    await button(first, "Turn on").press("Enter");
    await expect(
      first.getByRole("group", { name: "Chrome will ask about all your websites" }),
    ).toBeVisible();
    await shot(first, "rules-links-chrome-warning");
    await button(first, "Turn on without the card").press("Enter");
    await expect(button(first, "Show a card on the page instead")).toBeVisible();
    await shot(first, "rules-links-card-offer");
  });
});

// First run.

test.describe("first run", () => {
  test.use({ firstRun: true });

  for (const [name, urls] of [
    [
      "first-run-suggestions",
      [
        "https://gitlab.acme.example/1",
        "https://gitlab.acme.example/2",
        "https://birch.example/1",
        "https://birch.example/2",
        "https://calendar.example/week",
      ],
    ],
    ["first-run-no-suggestions", []],
  ] as const) {
    test(name, async ({ context }) => {
      await context.route(/\.example\//, (route) =>
        route.fulfill({ contentType: "text/html", body: "<title>Made up</title>" }),
      );
      await expect.poll(() => welcomePage(context)).toBeDefined();
      const welcome = welcomePage(context)!;
      for (const url of urls) await (await context.newPage()).goto(url);
      await loaded(welcome);
      await welcome.reload();
      await welcome.bringToFront();
      await expect(welcome.getByRole("checkbox")).toHaveCount(urls.length > 0 ? 4 : 1);
      await shot(welcome, name);
    });
  }
});
