import { expect, type Page, test as base } from "@playwright/test";
import { loaded, stopBackground, test as installed } from "./extension.ts";

const list = "http://127.0.0.1:5179/rules.html";

const rows = (page: Page) => page.locator("[data-rule]");
const row = (page: Page, id: string) => page.locator(`[data-rule="${id}"]`);
const done = (page: Page) => page.getByRole("button", { name: "Done", exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const siteBox = (page: Page) => page.getByRole("textbox", { name: "Value for “site is”" });

/** The review screen of the Rules page, with three made-up rules. */
const test = base.extend({
  page: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(list);
    await expect(rows(page)).toHaveCount(3);
    await use(page);
    expect(errors).toEqual([]);
  },
});

/** Escape has to reach the editor, which it only does while focus is inside it. */
async function escapeCloses(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(done(page)).toHaveCount(0);
  await expect(row(page, "pay")).toBeFocused();
}

test("Type it puts the cursor in the text box, and Escape closes the editor @smoke", async ({
  page,
}) => {
  await row(page, "pay").click();
  await button(page, "Type it").click();

  const box = page.getByRole("textbox", { name: "Value for “address is like”" });
  await expect(box).toBeFocused();
  await page.keyboard.press("End");
  await page.keyboard.type("/x");
  await expect(box).toHaveValue("docs.acme.example/pay/*/x");
  await escapeCloses(page);
});

const goingAway: [string, (page: Page) => Promise<void>][] = [
  ["Remove this condition", (page) => button(page, "Remove this condition").first().click()],
  ["Remove this action", (page) => button(page, "Remove this action").last().click()],
  [
    "Choose from list, with no group to rename",
    async (page) => {
      await page.getByRole("combobox", { name: "Group" }).click();
      await page.getByRole("option", { name: "New group…" }).click();
      await expect(page.getByRole("textbox", { name: "Group name" })).toBeFocused();
      await button(page, "Choose from list").click();
    },
  ],
  [
    "Add an action, once pinning leaves none to add",
    async (page) => {
      await page.getByRole("combobox", { name: "Add an action" }).click();
      await page.getByRole("option", { name: "Pin it" }).click();
      await expect(page.getByRole("combobox", { name: "Add an action" })).toHaveCount(0);
    },
  ],
];

for (const [name, press] of goingAway) {
  test(`focus stays in the editor after ${name}`, async ({ page }) => {
    await row(page, "pay").click();
    await press(page);

    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("BUTTON");
    await escapeCloses(page);
  });
}

test("Done adds back a changed rule that was deleted in another window", async ({ page }) => {
  await row(page, "news").click();
  await siteBox(page).fill("daily.acme.example");
  await button(page, "Delete news elsewhere").click();

  await expect(siteBox(page)).toHaveValue("daily.acme.example");
  await done(page).click();

  await expect(rows(page)).toHaveCount(3);
  await expect(row(page, "news")).toContainText("daily.acme.example");
  await expect(row(page, "news")).toBeFocused();
});

test("an untouched rule deleted in another window stays deleted", async ({ page }) => {
  await row(page, "news").click();
  await button(page, "Delete news elsewhere").click();

  await expect(done(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, "news")).toHaveCount(0);
});

test("one Undo puts back a renamed group and the changed rule", async ({ page }) => {
  await row(page, "news").click();
  await siteBox(page).fill("daily.acme.example");
  await button(page, "Rename").click();
  await page.getByRole("textbox", { name: "Group name" }).fill("Later");
  await done(page).click();

  await expect(row(page, "news")).toContainText("daily.acme.example");
  await expect(row(page, "blog")).toContainText("Later");

  await button(page, "Undo").click();

  await expect(row(page, "news")).toContainText("news.acme.example");
  await expect(row(page, "news")).toContainText("Reading");
  await expect(row(page, "blog")).toContainText("Reading");
});

test("one Undo puts back a renamed group and a rule that was emptied", async ({ page }) => {
  await row(page, "news").click();
  await button(page, "Rename").click();
  await page.getByRole("textbox", { name: "Group name" }).fill("Later");
  await siteBox(page).fill("");
  await done(page).click();

  await expect(rows(page)).toHaveCount(2);
  await expect(row(page, "blog")).toContainText("Later");

  await button(page, "Undo").click();

  await expect(rows(page)).toHaveCount(3);
  await expect(row(page, "blog")).toContainText("Reading");
});

async function renameTo(page: Page, name: string): Promise<void> {
  await button(page, "Rename").click();
  await page.getByRole("textbox", { name: "Group name" }).fill(name);
  await button(page, "Choose from list").click();
}

async function choose(page: Page, group: string): Promise<void> {
  await page.getByRole("combobox", { name: "Group" }).click();
  await page.getByRole("option", { name: group }).click();
}

for (const name of ["Bills", "Reading"]) {
  test(`one Undo puts back a rename and the new group ${name} made after it`, async ({ page }) => {
    await row(page, "news").click();
    await renameTo(page, "Later");
    await choose(page, "New group…");
    await page.getByRole("textbox", { name: "Group name" }).fill(name);
    await done(page).click();

    await expect(row(page, "news")).toContainText(name);
    await expect(row(page, "blog")).toContainText("Later");

    await button(page, "Undo").click();

    await expect(row(page, "news")).toContainText("Reading");
    await expect(row(page, "blog")).toContainText("Reading");
    await expect(row(page, "pay")).toContainText("Errands");
  });
}

test("one Undo puts back two renamed groups", async ({ page }) => {
  await row(page, "news").click();
  await renameTo(page, "Later");
  await choose(page, "Errands");
  await renameTo(page, "Chores");
  await done(page).click();

  await expect(row(page, "news")).toContainText("Chores");
  await expect(row(page, "pay")).toContainText("Chores");
  await expect(row(page, "blog")).toContainText("Later");

  await button(page, "Undo").click();

  await expect(row(page, "news")).toContainText("Reading");
  await expect(row(page, "pay")).toContainText("Errands");
  await expect(row(page, "blog")).toContainText("Reading");
});

test("two groups that swap names stay two groups", async ({ page }) => {
  await row(page, "news").click();
  await renameTo(page, "Spare");
  await choose(page, "Errands");
  await renameTo(page, "Reading");
  await choose(page, "Spare");
  await renameTo(page, "Errands");
  await done(page).click();

  await expect(row(page, "blog")).toContainText("Errands");
  await expect(row(page, "pay")).toContainText("Reading");
  await row(page, "news").click();
  await page.getByRole("combobox", { name: "Group" }).click();
  await expect(page.getByRole("option")).toHaveText(["Errands", "Reading", "New group…"]);
});

test("a renamed group keeps its new name when the rule then takes another", async ({ page }) => {
  await row(page, "news").click();
  await button(page, "Rename").click();
  await page.getByRole("textbox", { name: "Group name" }).fill("Later");
  await button(page, "Choose from list").click();
  await page.getByRole("combobox", { name: "Group" }).click();
  await page.getByRole("option", { name: "Errands" }).click();
  await done(page).click();

  await expect(row(page, "news")).toContainText("Errands");
  await expect(row(page, "blog")).toContainText("Later");
});

const titled = (title: string) => `data:text/html,<title>${title}</title>`;
const [ACME, BIRCH, CEDAR] = [titled("Acme"), titled("Birch"), titled("Cedar")];

type Edit = { type: string; [field: string]: unknown };
type Then = { group?: string; pin?: true };

const work = { id: "g-work", name: "Work", color: "purple" };
const later = { id: "g-later", name: "Later", color: "pink" };
/** A rule for pages with this in their title. */
const saveRule = (value: string, then: Then, group?: typeof work): Edit => ({
  type: "save-rule",
  rule: { id: value, when: "tab", any: false, conditions: [{ look: "title", value }], then },
  group,
});

async function edit(panel: Page, ...edits: Edit[]): Promise<void> {
  const answer = await panel.evaluate(
    (sent) => chrome.runtime.sendMessage({ do: "edit", edit: { type: "batch", edits: sent } }),
    edits,
  );
  expect(answer).toMatchObject({ ok: true });
}

/** Opens a page behind the panel. */
async function openPage(panel: Page, url: string): Promise<void> {
  await panel.evaluate((wanted) => chrome.tabs.create({ url: wanted, active: false }), url);
  await loaded(panel);
}

/** Where Chrome has the page: "pinned", or its group's name and colour. */
const placeOf = (panel: Page, url: string) =>
  panel.evaluate(async (wanted) => {
    const tab = (await chrome.tabs.query({})).find((each) => each.url === wanted);
    if (!tab) return "not open";
    if (tab.pinned) return "pinned";
    if (tab.groupId === -1) return "no group";
    // Asked for by its id, a group that has gone since is an error.
    const group = (await chrome.tabGroups.query({})).find(({ id }) => id === tab.groupId);
    return group ? `${group.title}, ${group.color}` : "changing group";
  }, url);

const goesTo = (panel: Page, url: string, place: string) =>
  expect.poll(() => placeOf(panel, url)).toBe(place);

installed(
  "a tab goes to its rule's group, and follows an edit without a reload",
  { tag: "@smoke" },
  async ({ panel }) => {
    await openPage(panel, BIRCH);
    await edit(panel, saveRule("Acme", { group: work.id }, work));
    const opening = panel.context().waitForEvent("page");
    await openPage(panel, ACME);
    await goesTo(panel, ACME, "Work, purple");

    const acme = await opening;
    await acme.evaluate(() => document.body.append("Typed by hand"));
    await edit(panel, saveRule("Acme", { group: later.id }, later));
    await goesTo(panel, ACME, "Later, pink");
    await edit(panel, { type: "rename-group", id: later.id, name: "Someday" });
    await goesTo(panel, ACME, "Someday, pink");
    await expect(acme.getByText("Typed by hand")).toHaveCount(1);
    expect(await placeOf(panel, BIRCH)).toBe("no group");
  },
);

installed("a rule pins open and new tabs, and unpins them once it's deleted", async ({ panel }) => {
  await openPage(panel, ACME);
  await edit(panel, saveRule("Acme", { pin: true }), saveRule("Cedar", { pin: true }));
  await goesTo(panel, ACME, "pinned");
  await openPage(panel, CEDAR);
  await goesTo(panel, CEDAR, "pinned");

  await edit(panel, { type: "delete-rule", id: "Acme" });
  await goesTo(panel, ACME, "no group");
  expect(await placeOf(panel, CEDAR)).toBe("pinned");
});

const FIR = "https://fir.example/";

for (const [name, on, place] of [
  ["keeps the old group when it's renamed, with the checkbox off", false, "Work, purple"],
  ["follows a rename of its group, with the checkbox on", true, "Office, purple"],
] as const) {
  installed(`a link's tab ${name}`, async ({ panel, context }) => {
    // Answered here, so that nothing is asked of the network.
    await context.route(/\.example\//, (route) => {
      const title = route.request().url() === FIR ? "Fir" : "Acme";
      const body = `<title>${title}</title><a href="${FIR}">Fir</a>`;
      return route.fulfill({ contentType: "text/html", body });
    });
    await edit(
      panel,
      saveRule("Acme", { group: work.id }, work),
      saveRule("Cedar", { group: later.id }, later),
      ...(on ? [{ type: "links-join", on }] : []),
    );
    const opener = await context.newPage();
    await opener.goto("https://acme.example/");
    await goesTo(panel, opener.url(), "Work, purple");

    await opener.getByRole("link").click({ modifiers: ["ControlOrMeta"] });
    await expect.poll(() => placeOf(panel, FIR)).not.toBe("not open");
    // Sorted after the link's tab, so by then that one is where it stays.
    await openPage(panel, CEDAR);
    await goesTo(panel, CEDAR, "Later, pink");
    expect(await placeOf(panel, FIR)).toBe("Work, purple");

    await edit(panel, { type: "rename-group", id: work.id, name: "Office" });
    await goesTo(panel, opener.url(), "Office, purple");
    expect(await placeOf(panel, FIR)).toBe(place);
  });
}

installed("a group renamed by hand while the code is stopped stays theirs", async ({ panel }) => {
  await edit(panel, saveRule("Acme", { group: work.id }, work));
  await openPage(panel, ACME);
  await goesTo(panel, ACME, "Work, purple");
  await stopBackground(panel);

  await panel.evaluate(async () => {
    const answer = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.addEventListener("success", () => resolve(request.result));
        request.addEventListener("error", () => reject(request.error!));
      });
    const db = await answer(indexedDB.open("layby"));
    const tabs = db.transaction("tabs", "readwrite").objectStore("tabs");
    // Chrome only stops the code by itself once a tab is older than this.
    for (const tab of (await answer(tabs.getAll())) as { openedAt: number }[]) {
      await answer(tabs.put({ ...tab, openedAt: tab.openedAt - 60_000 }));
    }
    db.close();
    const [group] = await chrome.tabGroups.query({ title: "Work" });
    await chrome.tabGroups.update(group!.id, { title: "Mine" });
  });

  const another = titled("Acme again");
  await openPage(panel, another);
  await goesTo(panel, another, "Work, purple");
  expect(await placeOf(panel, ACME)).toBe("Mine, purple");
});
