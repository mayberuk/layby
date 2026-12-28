import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./extension.ts";
import { putClosed } from "./saved.ts";

const address = (title: string) => `data:text/html,<title>${title}</title>`;
const NAMES = ["Orders board", "Birch notes", "Cedar report"];

const create = (popup: Page, title: string) =>
  popup.evaluate(
    async (url) => (await chrome.tabs.create({ url, active: false })).id!,
    address(title),
  );

const activate = (popup: Page, id: number) =>
  popup.evaluate((tab) => chrome.tabs.update(tab, { active: true }), id);

const frontTitle = (popup: Page) =>
  popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.title;
  });

const rows = (popup: Page) => popup.locator("[data-row]");
const rowTitles = (popup: Page) =>
  rows(popup).evaluateAll((found) => found.map((row) => row.getAttribute("title")));
const results = (popup: Page) => popup.locator("li:not([aria-hidden])");
const currentTab = (popup: Page) => popup.getByRole("region", { name: "Current tab" });
const search = (popup: Page) =>
  popup.getByRole("textbox", { name: "Find any tab, open or closed" });

/** The popup in a tab of its own, with the last of the three named tabs in front. */
async function openPopup(context: BrowserContext, origin: string) {
  const popup = await context.newPage();
  await popup.goto(`${origin}/popup.html`);
  const ids: number[] = [];
  for (const name of NAMES) ids.push(await create(popup, name));
  await activate(popup, ids[2]!);
  await expect(currentTab(popup)).toContainText("Cedar report");
  return { popup, ids };
}

test(
  "every open tab appears once, and choosing a row goes to it",
  { tag: "@smoke" },
  async ({ context, origin }) => {
    const { popup } = await openPopup(context, origin);
    const count = await popup.evaluate(async () => (await chrome.tabs.query({})).length);

    await expect(rows(popup)).toHaveCount(count - 1);
    const titles = await rowTitles(popup);
    expect(
      titles.filter((title) => NAMES.includes(title!)).sort((a, b) => a!.localeCompare(b!)),
    ).toEqual(["Birch notes", "Orders board"]);
    expect(titles).not.toContain("Cedar report");

    await rows(popup).filter({ hasText: "Birch notes" }).click();

    await expect.poll(() => frontTitle(popup)).toBe("Birch notes");
    await expect(currentTab(popup)).toContainText("Birch notes");
  },
);

test("choosing a tab in another window brings that window forward", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  const windowId = await popup.evaluate(
    async (url) => (await chrome.windows.create({ url }))!.id!,
    address("Far window"),
  );
  const home = await popup.evaluate(async () => (await chrome.windows.getCurrent()).id!);
  await popup.evaluate((id) => chrome.windows.update(id, { focused: true }), home);

  await rows(popup).filter({ hasText: "Far window" }).click();

  await expect
    .poll(() => popup.evaluate(async () => (await chrome.windows.getLastFocused()).id))
    .toBe(windowId);
});

test("a tab opened, renamed, grouped or closed shows without a reload", async ({
  context,
  origin,
}) => {
  const { popup, ids } = await openPopup(context, origin);

  const opened = context.waitForEvent("page");
  const id = await create(popup, "Delta plan");
  await expect.poll(() => rowTitles(popup)).toContain("Delta plan");

  await (
    await opened
  ).evaluate(() => {
    document.title = "Echo plan";
  });
  await expect.poll(() => rowTitles(popup)).toContain("Echo plan");
  expect(await rowTitles(popup)).not.toContain("Delta plan");

  await popup.evaluate(async (tab) => {
    const groupId = await chrome.tabs.group({ tabIds: tab });
    await chrome.tabGroups.update(groupId, { title: "Errands" });
  }, ids[2]!);
  await expect(currentTab(popup)).toContainText("Errands");

  await popup.evaluate((tab) => chrome.tabs.remove(tab), id);
  await expect.poll(() => rowTitles(popup)).not.toContain("Echo plan");
});

test("arrows reach every row, Enter chooses the first result and Escape clears", async ({
  context,
  origin,
}) => {
  const { popup } = await openPopup(context, origin);
  await expect.poll(() => rowTitles(popup)).toContain("Birch notes");
  await expect(search(popup)).toBeFocused();

  const count = await rows(popup).count();
  for (let at = 0; at < count; at++) {
    await popup.keyboard.press("ArrowDown");
    await expect(rows(popup).nth(at)).toBeFocused();
  }
  for (let at = 0; at < count; at++) await popup.keyboard.press("ArrowUp");
  await expect(search(popup)).toBeFocused();

  await search(popup).fill("birch");
  await popup.keyboard.press("ArrowDown");
  await popup.keyboard.press("Escape");
  await expect(search(popup)).toHaveValue("");
  await expect(search(popup)).toBeFocused();
  await expect(currentTab(popup)).toBeVisible();

  await search(popup).fill("birch");
  await popup.keyboard.press("Enter");
  await expect.poll(() => frontTitle(popup)).toBe("Birch notes");
});

test("closed tabs are found by title or address, marked, and listed after open ones", async ({
  context,
  origin,
}) => {
  const { popup } = await openPopup(context, origin);
  await putClosed(popup, [
    { url: "https://acme.example/invoices/41", title: "Quarterly ledger", closedAt: 1000 },
    { url: "https://acme.example/invoices/42", title: "Birch ledger", closedAt: 2000 },
  ]);

  await search(popup).fill("quarterly");
  await expect(results(popup)).toHaveText([/Quarterly ledger.*Closed/]);
  await expect(rows(popup)).toHaveCount(1);

  await search(popup).fill("invoices");
  await expect(results(popup)).toHaveText([/Birch ledger/, /Quarterly ledger/]);

  await search(popup).fill("birch");
  await expect(results(popup)).toHaveText([/Birch notes.*Open/, /Birch ledger.*Closed/]);

  await search(popup).fill("zebra");
  await expect(popup.getByRole("status")).toHaveText(
    "Nothing matches “zebra”. Try a word from the title or the address.",
  );
});

test("with 10,000 closed tabs the last word typed decides the results", async ({
  context,
  origin,
}) => {
  const { popup } = await openPopup(context, origin);
  await putClosed(
    popup,
    Array.from({ length: 10_000 }, (_, at) => ({
      url: `https://acme.example/articles/${at}`,
      title: at === 0 ? "Lantern article" : `Old article ${at}`,
      closedAt: at + 1,
    })),
  );

  const started = performance.now();
  await search(popup).pressSequentially("lantern");
  await expect(results(popup)).toHaveText([/Lantern article/]);
  const took = Math.round(performance.now() - started);
  console.log(`Searching 10,000 closed tabs, typing included: ${took} ms`);
  test.info().annotations.push({ type: "search time", description: `${took} ms` });

  await search(popup).fill("article");
  await expect(results(popup)).toHaveCount(100);
  await popup.locator("li[aria-hidden]").scrollIntoViewIfNeeded();
  await expect(results(popup)).toHaveCount(200);
  await search(popup).fill("articl");
  await expect(results(popup)).toHaveCount(100);
});

test("titles and the search box use the design's type, not Chrome's smaller one", async ({
  context,
  origin,
}) => {
  const { popup } = await openPopup(context, origin);
  const box = popup.getByRole("textbox", { name: "Find any tab, open or closed" });
  for (const part of [popup.locator("body"), box]) {
    await expect(part).toHaveCSS("font-size", "14.5px");
    await expect(part).toHaveCSS("font-family", /Hanken Grotesk/);
  }
});
