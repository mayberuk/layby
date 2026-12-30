import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test } from "./extension.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const WEEK_PAGE = "https://calendar.example/week";
const address = (title: string) => `data:text/html,<title>${title}</title>`;

const create = (popup: Page, url: string) =>
  popup.evaluate(async (to) => (await chrome.tabs.create({ url: to, active: false })).id!, url);

const button = (popup: Page, name: string) => popup.getByRole("button", { name, exact: true });
const message = (popup: Page) => popup.getByRole("status");
const current = (popup: Page) => popup.getByRole("region", { name: "Current tab" });
const row = (popup: Page, title: string) => popup.locator(`[data-row][title="${title}"]`);
const under = (popup: Page, heading: string) =>
  popup.locator("section", { has: popup.getByRole("heading", { name: heading, exact: true }) });
const snoozeBox = (popup: Page) =>
  popup.getByRole("textbox", { name: "Snooze until when? Try fri 2pm" });
const tomorrowAtNine = (popup: Page) => button(popup, "Snooze until tomorrow, 9:00 am");

const frontUrl = (popup: Page) =>
  popup.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.url;
  });

const tabsAt = (popup: Page, url: string) =>
  popup.evaluate(
    async (wanted) =>
      (await chrome.tabs.query({})).filter((tab) => (tab.url || tab.pendingUrl) === wanted).length,
    url,
  );

type Edit = Record<string, unknown>;

async function edit(popup: Page, change: Edit) {
  const answer = await popup.evaluate(
    (message) => chrome.runtime.sendMessage<object, { ok: boolean }>(message),
    { do: "edit", edit: change },
  );
  expect(answer.ok).toBe(true);
}

const saveRule = (popup: Page, id: string, look: string, value: string, then: object) =>
  edit(popup, {
    type: "save-rule",
    rule: { id, any: false, conditions: [{ look, value }], then },
  });

const savedRules = (popup: Page) =>
  popup.evaluate(async () => {
    const { settings } = await chrome.storage.local.get<{
      settings: { shared: { rules: { conditions: { value: string }[]; then: object }[] } };
    }>("settings");
    return settings.shared.rules.map(({ conditions, then }) => [conditions[0]?.value, then]);
  });

/** The popup in a tab of its own, with a made-up page in front. */
async function openPopup(context: BrowserContext, origin: string, front = address("Cedar report")) {
  await context.route("https://calendar.example/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>Calendar</title>" }),
  );
  const popup = await context.newPage();
  await popup.goto(`${origin}/popup.html`);
  const id = await create(popup, front);
  await popup.evaluate((tab) => chrome.tabs.update(tab, { active: true }), id);
  const title = front === WEEK_PAGE ? "Calendar" : "Cedar report";
  await expect(current(popup)).toContainText(title);
  return { popup, front, id };
}

/** Found by its address, because a tab coming back also counts as a new page. */
async function rulesPage(context: BrowserContext): Promise<Page> {
  const find = () => context.pages().find((page) => page.url().includes("/rules.html"));
  await expect.poll(() => !!find()).toBe(true);
  return find()!;
}

/** Reaches a control with Tab alone, which shows that the keyboard can get there. */
async function press(popup: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < 60; presses++) {
    if (await target.evaluate((each) => each === document.activeElement)) break;
    await popup.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
  await popup.keyboard.press("Enter");
}

/** After a week, so that closing times aren't all held back to its end. */
async function endFirstWeek(popup: Page) {
  await popup.evaluate(
    async (installedAt) => {
      const { settings } = await chrome.storage.local.get<{ settings: object }>("settings");
      await chrome.storage.local.set({ settings: { ...settings, installedAt } });
    },
    Date.now() - 30 * DAY,
  );
  await popup.reload();
}

test("tabs are under the day they close, and a new limit changes that at once", async ({
  context,
  origin,
}) => {
  const { popup } = await openPopup(context, origin);
  await endFirstWeek(popup);
  await create(popup, address("Birch notes"));
  await create(popup, address("Alder ledger"));
  await saveRule(popup, "soon", "title", "Birch", { close: 20 * MINUTE });

  const soon = new Date(Date.now() + 20 * MINUTE).getDate() === new Date().getDate();
  const heading = soon ? "Closes today" : "Closes tomorrow";
  await expect(under(popup, heading).locator('[title="Birch notes"]')).toContainText("20 min");
  await expect(under(popup, "Later").locator('[title="Alder ledger"]')).toContainText("3 days");

  await saveRule(popup, "soon", "title", "Birch", { close: 14 * DAY });

  await expect(under(popup, "Later").locator('[title="Birch notes"]')).toContainText("14 days");
});

test(
  "snoozing by typing says until when, and Undo brings the tab back",
  { tag: "@smoke" },
  async ({ context, origin }) => {
    const { popup, front } = await openPopup(context, origin);

    await button(popup, "Snooze").click();
    await expect(snoozeBox(popup)).toBeFocused();
    await snoozeBox(popup).fill("fri 2pm");
    await popup.keyboard.press("Enter");

    await expect(message(popup)).toHaveText(
      /^Snoozed until (tomorrow|Friday|next Friday), 2:00 pm\.Undo$/,
    );
    await expect.poll(() => tabsAt(popup, front)).toBe(0);
    await expect(under(popup, "Coming back").locator('[title="Cedar report"]')).toContainText(
      "2 pm",
    );

    await button(popup, "Undo").click();
    await expect.poll(() => tabsAt(popup, front)).toBe(1);
    await expect(row(popup, "Cedar report").or(current(popup))).toContainText(["Cedar report"]);
    await expect(popup.getByRole("heading", { name: "Coming back" })).toHaveCount(0);
  },
);

test("a pressed square snoozes, and choosing the row opens the tab again", async ({
  context,
  origin,
}) => {
  const { popup, front } = await openPopup(context, origin);

  await button(popup, "Snooze").click();
  await button(popup, "Tomorrow, 9:00 am").click();
  await tomorrowAtNine(popup).click();

  await expect(message(popup)).toHaveText("Snoozed until tomorrow, 9:00 am.Undo");
  await expect(row(popup, "Cedar report")).toContainText("Tomorrow 9 am");
  await popup.keyboard.type("cedar");
  await expect(row(popup, "Cedar report")).toContainText("Snoozed");

  await row(popup, "Cedar report").click();

  // The search can say nothing matches for a moment, while the tab moves between its lists.
  await expect(message(popup).filter({ hasText: "open again" })).toHaveText(
    "Cedar report is open again.Undo",
  );
  await expect.poll(() => tabsAt(popup, front)).toBe(1);
});

test("Keep keeps a tab open, and pressing it again lets it close", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await expect(current(popup)).toContainText("Closes after 3 days unused");

  await button(popup, "Keep").click();
  await expect(button(popup, "Kept")).toHaveAttribute("aria-pressed", "true");
  await expect(current(popup)).toContainText("Stays open");

  await button(popup, "Kept").click();
  await expect(button(popup, "Keep")).toHaveAttribute("aria-pressed", "false");
  await expect(current(popup)).toContainText("Closes after 3 days unused");
});

test("Always pin this site writes the rule, and Undo takes it away", async ({
  context,
  origin,
}) => {
  const { popup } = await openPopup(context, origin, WEEK_PAGE);

  await button(popup, "Pin").click();
  await expect(message(popup)).toHaveText("Pinned.Always pin this siteUndo");
  await expect(button(popup, "Keep")).toBeDisabled();
  await button(popup, "Always pin this site").click();

  await expect(message(popup)).toHaveText("This site is always pinned now.Undo");
  await expect(button(popup, "Undo")).toBeFocused();
  await expect(button(popup, "Edit rule")).toBeVisible();
  expect(await savedRules(popup)).toEqual([["calendar.example", { pin: true }]]);

  await button(popup, "Undo").click();

  await expect(button(popup, "Make a rule")).toBeVisible();
  expect(await savedRules(popup)).toEqual([]);
});

test("the rule link opens the Rules page at the rule that matches", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin, WEEK_PAGE);
  await saveRule(popup, "cal", "site", "calendar.example", { close: DAY });

  await button(popup, "Edit rule").click();

  const rules = await rulesPage(context);
  await expect(rules.getByRole("textbox", { name: "Value for “site is”" })).toHaveValue(
    "calendar.example",
  );
});

test("with no rule, the link starts one made from the tab", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin, WEEK_PAGE);

  await button(popup, "Make a rule").click();

  const rules = await rulesPage(context);
  await expect(rules.getByRole("button", { name: "Done", exact: true })).toBeVisible();
  await expect(rules.getByRole("button", { name: "calendar.example" })).toBeVisible();
});

test("by keyboard alone: keep, pin, always pin and undo", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin, WEEK_PAGE);

  await press(popup, button(popup, "Keep"));
  await expect(button(popup, "Kept")).toHaveAttribute("aria-pressed", "true");
  await press(popup, button(popup, "Pin"));
  await press(popup, button(popup, "Always pin this site"));
  await expect(message(popup)).toHaveText("This site is always pinned now.Undo");
  await expect(button(popup, "Undo")).toBeFocused();
  await popup.keyboard.press("Enter");

  await expect(message(popup)).toHaveCount(0);
  expect(await savedRules(popup)).toEqual([]);
});

test("by keyboard alone: snooze, undo and the rule link", async ({ context, origin }) => {
  const { popup, front } = await openPopup(context, origin);

  await press(popup, button(popup, "Snooze"));
  await expect(snoozeBox(popup)).toBeFocused();
  await popup.keyboard.type("tomorrow");
  await popup.keyboard.press("Enter");
  await expect(message(popup)).toHaveText("Snoozed until tomorrow, 9:00 am.Undo");
  await press(popup, button(popup, "Undo"));
  await expect.poll(() => tabsAt(popup, front)).toBe(1);

  await press(popup, button(popup, "Make a rule"));
  const rules = await rulesPage(context);
  await expect(rules.getByRole("button", { name: "Done", exact: true })).toBeVisible();
});

test("the shortcut opens the popup at Snooze, and Escape goes back", async ({
  context,
  origin,
}) => {
  const { popup } = await openPopup(context, origin);
  const [worker] = context.serviceWorkers();
  // Headless Chromium has no toolbar to open a popup from, and no way to press the shortcut.
  await worker!.evaluate(() => {
    chrome.action.openPopup = async () => {};
    const command = chrome.commands.onCommand as unknown as { dispatch(name: string): void };
    command.dispatch("snooze");
  });
  const wish = () => popup.evaluate(() => chrome.storage.session.get("popupView"));
  await expect.poll(wish).toEqual({ popupView: "snooze" });

  await popup.reload();

  await expect(snoozeBox(popup)).toBeFocused();
  await expect(tomorrowAtNine(popup)).toBeVisible();
  await popup.keyboard.press("Escape");
  await expect(current(popup)).toBeVisible();
});

test("focus stays on its day when the grid moves on to tomorrow", async ({ context, origin }) => {
  // Tomorrow, so the background's real clock never sees a snooze time that has passed.
  const evening = new Date(Date.now() + DAY);
  evening.setHours(17, 59, 0, 0);
  const { popup } = await openPopup(context, origin);
  await popup.clock.install({ time: evening });
  await popup.reload();
  await button(popup, "Snooze").click();
  await button(popup, "Tomorrow, 9:00 am").focus();

  await popup.clock.fastForward(2 * MINUTE);

  await expect(popup.getByRole("group", { name: "Day and time" })).toBeVisible();
  await expect(popup.locator("button:disabled")).toHaveCount(0);
  await expect(popup.locator("button:focus")).toHaveAccessibleName("Tomorrow, 9:00 am");
});

test("opening the popup takes the mark off the icon", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  const badge = () => popup.evaluate(() => chrome.action.getBadgeText({}));
  await popup.evaluate(() => chrome.action.setBadgeText({ text: "•" }));

  await popup.reload();

  await expect.poll(badge).toBe("");
});

test("the first week lists what would have closed, and a row goes to the tab", async ({
  context,
  origin,
}) => {
  const popup = await context.newPage();
  await popup.clock.install();
  await popup.goto(`${origin}/popup.html`);
  const front = await create(popup, address("Cedar report"));
  await create(popup, address("Birch notes"));
  await popup.evaluate((id) => chrome.tabs.update(id, { active: true }), front);
  await saveRule(popup, "soon", "title", "Birch", { close: 20 * MINUTE });
  const footer = popup.getByRole("button", { name: /^Would have closed/ });
  await expect(row(popup, "Birch notes")).toBeVisible();
  await expect(footer).toHaveCount(0);

  await popup.clock.fastForward(21 * MINUTE);

  await expect(footer).toHaveText("Would have closed1");
  await footer.click();
  await expect(popup.getByRole("heading", { name: "Would have closed" })).toBeVisible();
  await expect(
    // No date when the fast-forward has crossed midnight, which leaves six days.
    popup.getByText(/^Closing starts on \w+day(, \w{3} \d{1,2})?, \d{1,2}:\d\d (am|pm)\.$/),
  ).toBeVisible();
  await expect(popup.locator("[data-row]")).toHaveText(["Birch notesUnused for 20 minutes"]);
  await expect(button(popup, "Back to tabs")).toBeFocused();
  await popup.keyboard.press("Escape");
  await expect(current(popup)).toBeVisible();

  await press(popup, footer);
  await press(popup, row(popup, "Birch notes"));

  await expect.poll(() => frontUrl(popup)).toBe(address("Birch notes"));
});
