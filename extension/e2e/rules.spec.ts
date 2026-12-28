import { expect, type Page, test } from "@playwright/test";

const list = "http://127.0.0.1:5179/rules.html";

const rows = (page: Page) => page.locator("[data-rule]");
const row = (page: Page, id: string) => page.locator(`[data-rule="${id}"]`);
const done = (page: Page) => page.getByRole("button", { name: "Done", exact: true });
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const siteBox = (page: Page) => page.getByRole("textbox", { name: "Value for “site is”" });

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(list);
  await expect(rows(page)).toHaveCount(3);
});

test.afterEach(() => {
  expect(errors).toEqual([]);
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
