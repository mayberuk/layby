import type { BrowserContext, Page } from "@playwright/test";

import { expect, loaded, test, welcomePage } from "./extension.ts";

test.use({ firstRun: true });

const GITLAB = ["https://gitlab.acme.example/1", "https://gitlab.acme.example/2"];
const BIRCH = ["https://birch.example/1", "https://birch.example/2"];
const CALENDAR = "https://calendar.example/week";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const tick = (page: Page, name: RegExp | string) => page.getByRole("checkbox", { name });

/** The first-run page, loaded again so that it sees these tabs. */
async function firstRun(context: BrowserContext, urls: string[]): Promise<Page> {
  await context.route(/\.example\//, (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Made up</title>" }),
  );
  await expect.poll(() => welcomePage(context)).toBeDefined();
  const welcome = welcomePage(context)!;
  for (const url of urls) await (await context.newPage()).goto(url);
  await loaded(welcome);
  await welcome.reload();
  await welcome.bringToFront();
  if (urls.includes(CALENDAR)) {
    await welcome.getByRole("checkbox", { name: /calendar\.example/ }).waitFor({ timeout: 8000 }).catch(async () => {
      console.log("PROBE-PAGE", JSON.stringify(await welcome.locator("body").innerText()));
      console.log("PROBE-TABS", JSON.stringify(await welcome.evaluate(async () => (await chrome.tabs.query({})).map((t) => [t.url, t.status]))));
      console.log("PROBE-VIEW", JSON.stringify(await welcome.evaluate(() => chrome.runtime.sendMessage({ do: "look" }))));
    });
  }
  return welcome;
}

/** The made-up tabs as Chrome has them. */
const tabs = (page: Page) =>
  page.evaluate(async () => {
    const titles = new Map((await chrome.tabGroups.query({})).map(({ id, title }) => [id, title]));
    return (await chrome.tabs.query({}))
      .filter(({ url }) => url?.includes(".example/"))
      .map(({ url, pinned, groupId }) => ({ url, pinned, group: titles.get(groupId) ?? null }))
      .sort((a, b) => a.url!.localeCompare(b.url!));
  });

const sites = (page: Page) =>
  page.evaluate(async () => {
    const { settings } = await chrome.storage.local.get<{
      settings: { shared: { rules: { conditions: { value: string }[] }[] } };
    }>("settings");
    return settings.shared.rules.map((rule) => rule.conditions[0]!.value);
  });

const untouched = (urls: string[]) =>
  urls.toSorted().map((url) => ({ url, pinned: false, group: null }));

const introduction =
  "Tabs you stop using close by themselves, and you can find them again. " +
  "For the first week, Layby only shows what it would have closed.";

test(
  "only the ticked rules are added, and one Undo takes them back",
  { tag: "@smoke" },
  async ({ context }) => {
    const all = [...GITLAB, ...BIRCH, CALENDAR];
    const page = await firstRun(context, all);

    await expect(page.getByText(introduction, { exact: true })).toBeVisible();
    await expect(page.getByRole("checkbox", { checked: true })).toHaveCount(3);
    await expect(button(page, "Add 3 rules and start")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Links from other apps" })).toBeVisible();
    await expect(
      page.getByText(
        "Links from chat and email can open in the right profile. " +
          "This needs a small helper app, and Layby in each profile.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(tick(page, "Set this up next")).not.toBeChecked();
    expect(await tabs(page)).toEqual(untouched(all));
    await tick(page, /birch\.example/).uncheck();
    await button(page, "Add 2 rules and start").click();

    await expect(page.getByText("2 rules added.", { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/rules\.html$/);
    expect(await sites(page)).toEqual(["gitlab.acme.example", "calendar.example"]);
    await expect
      .poll(() => tabs(page))
      .toEqual([
        { url: BIRCH[0], pinned: false, group: null },
        { url: BIRCH[1], pinned: false, group: null },
        { url: CALENDAR, pinned: true, group: null },
        { url: GITLAB[0], pinned: false, group: "Gitlab" },
        { url: GITLAB[1], pinned: false, group: "Gitlab" },
      ]);

    await button(page, "Undo").click();
    await expect.poll(() => sites(page)).toEqual([]);
  },
);

test("closing the page adds no rule and changes no tab", async ({ context, origin }) => {
  const all = [...GITLAB, CALENDAR];
  const page = await firstRun(context, all);
  await expect(button(page, "Add 2 rules and start")).toBeVisible();

  await page.close();
  const panel = await context.newPage();
  await panel.goto(`${origin}/rules.html`);
  await panel.evaluate(() => chrome.runtime.sendMessage({ do: "look" }));

  expect(await sites(panel)).toEqual([]);
  expect(await tabs(panel)).toEqual(untouched(all));
});

test("by keyboard, ticked links are carried on to the Rules page", async ({ context }) => {
  const page = await firstRun(context, [CALENDAR]);
  const visited: string[] = [];
  page.on("framenavigated", (frame) => visited.push(frame.url()));

  await tick(page, /calendar\.example/).focus();
  await page.keyboard.press("Tab");
  await expect(tick(page, "Set this up next")).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("Tab");
  await expect(button(page, "Add 1 rule and set up links")).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(page.getByText("1 rule added.", { exact: true })).toBeVisible();
  expect(visited[0]).toMatch(/\/rules\.html#added=1&undo=[\w-]+&links$/);
  await expect(button(page, "Undo")).toBeVisible();
  await expect(page.getByRole("heading", { name: "First, install the helper" })).toBeVisible();
});

test("with no tabs to suggest from, the button reads Start", async ({ context }) => {
  const page = await firstRun(context, []);

  await expect(page.getByText(introduction, { exact: true })).toBeVisible();
  await expect(button(page, "Start")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(1);
  await button(page, "Start").click();

  await expect(page).toHaveURL(/\/rules\.html$/);
  expect(await sites(page)).toEqual([]);
});

/** Answers the page's "begin" in place of the background code, keeping count. */
const refuse = (page: Page, problem: string) =>
  page.evaluate((why) => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.assign(window, { pressed: 0 });
    Object.assign(chrome.runtime, {
      sendMessage(message: { do: string }) {
        if (message.do !== "begin") return send(message);
        (window as unknown as { pressed: number }).pressed += 1;
        return Promise.resolve({ ok: false, problem: why });
      },
    });
  }, problem);

for (const [problem, words] of [
  ["not-saved", "That couldn’t be saved, so nothing changed."],
  ["failed", "That didn’t work. Try again."],
] as const) {
  test(`a ${problem} answer keeps the page and its ticks`, async ({ context }) => {
    const page = await firstRun(context, [CALENDAR, ...GITLAB]);
    await tick(page, /calendar\.example/).uncheck();
    await refuse(page, problem);

    await button(page, "Add 1 rule and start").click();

    await expect(page.getByText(words, { exact: true })).toBeVisible();
    await expect(page).toHaveURL(/\/welcome\.html$/);
    await expect(tick(page, /calendar\.example/)).not.toBeChecked();
    await button(page, "Add 1 rule and start").click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { pressed: number }).pressed))
      .toBe(2);
  });
}

test("a rule that arrived meanwhile isn't counted as added", async ({ context }) => {
  const page = await firstRun(context, [CALENDAR, "http://localhost.example/", ...GITLAB]);
  // The page makes its suggestions once, and a rule that arrives before then takes one away.
  await expect(button(page, "Add 2 rules and start")).toBeVisible();
  await page.evaluate(() =>
    chrome.runtime.sendMessage({
      do: "edit",
      edit: { type: "pin-site", id: "theirs", site: "calendar.example" },
    }),
  );

  await button(page, "Add 2 rules and start").click();

  await expect(page.getByText("1 rule added.", { exact: true })).toBeVisible();
  expect(await sites(page)).toEqual(["gitlab.acme.example", "calendar.example"]);
});

test("with nothing ticked, only the links are set up", async ({ context }) => {
  const page = await firstRun(context, [CALENDAR]);
  const visited: string[] = [];
  page.on("framenavigated", (frame) => visited.push(frame.url()));

  await tick(page, /calendar\.example/).uncheck();
  await expect(button(page, "Start without rules")).toBeVisible();
  await tick(page, "Set this up next").check();
  await button(page, "Start without rules and set up links").click();

  await expect(page).toHaveURL(/\/rules\.html$/);
  expect(visited[0]).toMatch(/\/rules\.html#links$/);
  expect(await sites(page)).toEqual([]);
});

test("tabs that can't be read leave a page that still starts", async ({ context }) => {
  const page = await firstRun(context, [CALENDAR]);
  await page.addInitScript(() => {
    const send = chrome.runtime.sendMessage.bind(chrome.runtime);
    Object.assign(chrome.runtime, {
      sendMessage: (message: { do: string }) =>
        message.do === "look" ? Promise.resolve({ ok: false }) : send(message),
    });
  });
  await page.reload();

  await expect(button(page, "Start")).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(1);
});
