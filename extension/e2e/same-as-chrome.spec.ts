import type { Page } from "@playwright/test";
import { frameHasText } from "../src/chrome/typed.ts";
import { chromeChecks } from "../src/testing/chrome-checks.ts";
import { pretendChrome } from "../src/testing/pretend-chrome.ts";
import { expect, stopBackground, test, loaded } from "./extension.ts";

test("the injected check finds edits in documents and nested open and closed shadow roots", async ({
  panel: page,
}) => {
  await page.setContent("");
  await page.evaluate(() => {
    const outer = document.body.attachShadow({ mode: "open" });
    const host = document.createElement("div");
    outer.append(host);
    const inner = host.attachShadow({ mode: "closed" });
    inner.innerHTML = "<textarea>draft</textarea>";
  });
  expect(await page.evaluate(frameHasText)).toBe(true);
  for (const type of ["text", "search", "email", "tel", "url", "password", "number"]) {
    await page.setContent(`<input type="${type}" value="1">`);
    expect(await page.evaluate(frameHasText), type).toBe(true);
  }
  for (const [html, expected] of [
    ["<input><textarea></textarea><input type=hidden value=1><input type=checkbox checked>", false],
    ["<input value=' '>", true],
    ["<textarea> </textarea>", true],
    ["<div contenteditable>  <br></div>", false],
    ["<div contenteditable><p>draft</p></div>", true],
    ["<div contenteditable=false>article</div>", false],
    ["<div contenteditable=plaintext-only>notes</div>", true],
  ] as const) {
    await page.setContent(html);
    expect(await page.evaluate(frameHasText), html).toBe(expected);
  }
  await page.setContent("");
  await page.evaluate(() => {
    document.designMode = "on";
  });
  expect(await page.evaluate(frameHasText)).toBe(true);
});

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

// Chrome puts the tab behind, just after its opener and in the same group.
const LINKED = { sameGroup: true, fromOpener: true, placesAfter: 1, active: false };

test("real Chrome opens a link from a grouped tab in that group", async ({ context, panel }) => {
  // Answered here, so nothing is asked of the network.
  await context.route("https://acme.example/**", (route) =>
    route.fulfill({ contentType: "text/html", body: '<a href="/invoices">Invoices</a>' }),
  );
  const page = await context.newPage();
  await page.goto("https://acme.example/orders");
  const tabs = () => panel.evaluate(() => chrome.tabs.query({ url: "https://acme.example/*" }));
  const [opener] = await tabs();
  await panel.evaluate((id) => chrome.tabs.group({ tabIds: id }), opener!.id!);
  await page.bringToFront();
  await page.getByRole("link").click({ modifiers: ["ControlOrMeta"] });

  // Both loaded first, because Chrome's address filter can leave out a tab that is still loading.
  await expect
    .poll(async () => (await tabs()).filter((tab) => tab.status === "complete").length)
    .toBe(2);
  const [from, linked] = await tabs();
  expect({
    sameGroup: linked!.groupId === from!.groupId && linked!.groupId !== -1,
    fromOpener: linked!.openerTabId === from!.id,
    placesAfter: linked!.index - from!.index,
    active: linked!.active,
  }).toEqual(LINKED);
});

test("the pretend Chrome opens a link from a grouped tab in that group", async () => {
  const pretend = pretendChrome({
    windows: [[{ url: "https://acme.example/orders", group: { title: "Orders" } }]],
  });
  try {
    const [opener] = await chrome.tabs.query({});
    await pretend.person.link(opener!.id!, "https://acme.example/invoices");
    const [from, linked] = await chrome.tabs.query({});
    expect({
      sameGroup: linked!.groupId === from!.groupId && linked!.groupId !== -1,
      fromOpener: linked!.openerTabId === from!.id,
      placesAfter: linked!.index - from!.index,
      active: linked!.active,
    }).toEqual(LINKED);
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

// The connection is made up, because a real restart can't be timed to fall between two polls.
test("stopping the background code doesn't wait for one that started since", async () => {
  const home = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
  const worker = (targetId: string) => ({
    targetId,
    type: "service_worker",
    url: `${home}/background.js`,
  });
  let targetInfos = [worker("first")];
  const closed: string[] = [];
  const session = {
    async send(method: string, wanted?: { targetId: string }) {
      // Lets the test's own time limit end a wait that never finishes.
      await new Promise((resolve) => setImmediate(resolve));
      if (method === "Target.getTargets") return { targetInfos };
      closed.push(wanted!.targetId);
      targetInfos = [worker("second")];
      return { success: true };
    },
    detach: async () => {},
  };
  const browser = { newBrowserCDPSession: async () => session };
  const panel = { url: () => `${home}/rules.html`, context: () => ({ browser: () => browser }) };

  test.setTimeout(5000);
  await stopBackground(panel as unknown as Page);
  expect(closed).toEqual(["first"]);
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

  await loaded(before);
  await installed.quit("normal");
  await installed.start({ restore: true });
  const after = await installed.panel();
  await expect.poll(() => icons(after)).toEqual(both);
});
