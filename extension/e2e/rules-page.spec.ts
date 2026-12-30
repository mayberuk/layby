import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test } from "./extension.ts";
import { putClosed } from "./saved.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const siteRule = (id: string, value: string) => ({
  id,
  when: "tab",
  any: false,
  conditions: [{ look: "site", value }],
  then: { close: DAY },
});
const TWO_RULES = [siteRule("one", "one.example"), siteRule("two", "two.example")];
const GROUPS = [
  { id: "r", name: "Reviews", color: "orange" },
  { id: "c", name: "Claude", color: "purple" },
];
const WITH_GROUPS = { groups: GROUPS, order: ["r", "c", "other", "dormant"] };

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const newRule = (page: Page) => button(page, "New tab rule");
const done = (page: Page) => button(page, "Done");
const undo = (page: Page) => button(page, "Undo");
const rows = (page: Page) => page.locator("[data-rule]");
const row = (page: Page, text: string) => rows(page).filter({ hasText: text });
const siteBox = (page: Page) => page.getByRole("textbox", { name: "Value for “site is”" });
const dropdown = (page: Page, name: string) => page.getByRole("combobox", { name, exact: true });
const option = (page: Page, name: string) => page.getByRole("option", { name, exact: true });
const chip = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp(`^${name},`) });
const anyOther = (page: Page) => page.getByRole("listitem").filter({ hasText: "Any other tab" });
const chips = (page: Page) =>
  page
    .locator("button[draggable=true]")
    .evaluateAll((found) => found.map((each) => each.getAttribute("title")));
const status = (page: Page, text: string) => page.getByRole("status").filter({ hasText: text });
/** A pane's button in the menu, whose name can end in a count or "Off". */
const nav = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Settings" }).getByRole("button", {
    name: new RegExp(`^${name}`),
  });
const toggle = (page: Page, name: string) => page.getByRole("switch", { name, exact: true });
const joins = (page: Page) => toggle(page, "Links join the group of the tab that opened them");
const linking = (page: Page) => toggle(page, "Open each link in the right profile");

/** Undo pressed before the last change is answered is ignored, so this waits for the answer. */
async function undoLast(page: Page) {
  await undo(page).click();
  await expect(undo(page)).toHaveCount(0);
}

async function choose(page: Page, name: string, value: string) {
  await dropdown(page, name).click();
  await option(page, value).click();
}

async function openRules(context: BrowserContext, origin: string, changes?: object) {
  const page = await context.newPage();
  await page.goto(`${origin}/rules.html`);
  await expect(newRule(page)).toBeVisible();
  if (changes) await seed(page, changes);
  return page;
}

async function openPane(context: BrowserContext, origin: string, pane: string, changes?: object) {
  const page = await openRules(context, origin, changes);
  await nav(page, pane).click();
  return page;
}

/** Until the background code has said there's no helper, so that it can't undo what follows. */
const noHelper = (page: Page) => expect(nav(page, "Profiles")).toContainText("!");

/** Changes what's stored, as another window would. */
async function seed(page: Page, changes: object) {
  await page.evaluate(async (next) => {
    const { settings } = await chrome.storage.local.get<{ settings: { shared: object } }>(
      "settings",
    );
    await chrome.storage.local.set({
      settings: { ...settings, shared: { ...settings.shared, ...next } },
    });
    new BroadcastChannel("layby").postMessage("settings");
  }, changes);
}

type Stored = {
  rules: { id: string; conditions: { value: string }[] }[];
  order: string[];
  dormantAfter: number | null;
  closeAfter: number | null;
  linksJoinGroup: boolean;
};

const stored = (page: Page) =>
  page.evaluate(
    async () =>
      (await chrome.storage.local.get<{ settings: { shared: Stored } }>("settings")).settings
        .shared,
  );
const values = async (page: Page) =>
  (await stored(page)).rules.map((rule) => rule.conditions[0]!.value);

/** A page at a made-up address, answered here so that nothing is asked of the network. */
async function visit(context: BrowserContext, address: string, title: string) {
  await context.route(`https://${address}`, (route) =>
    route.fulfill({ contentType: "text/html", body: `<title>${title}</title>` }),
  );
  const page = await context.newPage();
  await page.goto(`https://${address}`);
  return page;
}

async function focusShows(page: Page) {
  await expect(page.locator(":focus")).toBeInViewport();
}

async function tabTo(page: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < 60; presses++) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
    await focusShows(page);
  }
  await expect(target).toBeFocused();
}

/** Holds back every later read of the database until `release` is called. */
async function holdReads(page: Page) {
  await page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("layby");
      request.onsuccess = () => resolve(request.result);
    });
    const tabs = database.transaction("tabs", "readwrite").objectStore("tabs");
    let isHeld = true;
    const hold = () => {
      if (isHeld) tabs.count().onsuccess = hold;
    };
    hold();
    (globalThis as unknown as { release: () => void }).release = () => {
      isHeld = false;
      database.close();
    };
  });
}
const release = (page: Page) =>
  page.evaluate(() => (globalThis as unknown as { release: () => void }).release());

test(
  "make, edit, move and delete a rule by mouse, each with undo",
  { tag: "@smoke" },
  async ({ context, origin }) => {
    const page = await openRules(context, origin, { rules: TWO_RULES });
    await expect(rows(page)).toHaveCount(2);

    await newRule(page).click();
    await button(page, "Start blank").click();
    await siteBox(page).fill("acme.example");
    await choose(page, "Add an action", "Close it after");
    await done(page).click();

    await expect(status(page, "Rule saved.")).toBeVisible();
    await expect(done(page)).toHaveCount(0);
    await expect.poll(() => values(page)).toEqual(["acme.example", "one.example", "two.example"]);
    await expect(row(page, "acme.example")).toContainText("closes after 3 days");
    await undoLast(page);
    await expect.poll(() => values(page)).toEqual(["one.example", "two.example"]);
    await expect(rows(page)).toHaveCount(2);

    await row(page, "one.example").click();
    await siteBox(page).fill("uno.example");
    await done(page).click();
    await expect(status(page, "Rule saved.")).toBeVisible();
    await expect(row(page, "uno.example")).toBeVisible();
    await undoLast(page);
    await expect.poll(() => values(page)).toEqual(["one.example", "two.example"]);

    await row(page, "two.example").click();
    await button(page, "Move up").click();
    await expect(status(page, "Rule moved.")).toBeVisible();
    await expect.poll(() => values(page)).toEqual(["two.example", "one.example"]);
    // Done changes nothing more, so Undo for the move stays on offer.
    await done(page).click();
    await expect(done(page)).toHaveCount(0);
    await expect(status(page, "Rule moved.")).toBeVisible();
    await undoLast(page);
    await expect.poll(() => values(page)).toEqual(["one.example", "two.example"]);

    await row(page, "one.example").click();
    await button(page, "Delete").click();
    await expect(status(page, "Rule deleted.")).toBeVisible();
    await expect(rows(page)).toHaveCount(1);
    await undoLast(page);
    await expect(rows(page)).toHaveCount(2);
    await expect.poll(() => values(page)).toEqual(["one.example", "two.example"]);
  },
);

test("the keyboard makes, edits, orders, deletes and undoes, with focus always on view", async ({
  context,
  origin,
}) => {
  const page = await openRules(context, origin, { ...WITH_GROUPS, rules: TWO_RULES });
  await expect(rows(page)).toHaveCount(2);

  await tabTo(page, newRule(page));
  await page.keyboard.press("Enter");
  await tabTo(page, button(page, "Start blank"));
  await page.keyboard.press("Enter");
  await focusShows(page);
  await tabTo(page, siteBox(page));
  await page.keyboard.type("acme.example");
  await tabTo(page, dropdown(page, "Add an action"));
  await page.keyboard.press("Enter");
  await expect(option(page, "Put it in the group")).toHaveCount(0);
  for (let presses = 0; presses < 5; presses++) {
    const item = option(page, "Close it after");
    if (await item.evaluate((element) => element === document.activeElement)) break;
    await page.keyboard.press("ArrowDown");
  }
  await page.keyboard.press("Enter");
  await expect(dropdown(page, "Time unused")).toBeVisible();
  await tabTo(page, done(page));
  await page.keyboard.press("Enter");
  await expect(row(page, "acme.example")).toBeFocused();
  await focusShows(page);

  await tabTo(page, undo(page));
  await page.keyboard.press("Enter");
  await expect(undo(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(2);
  await focusShows(page);

  await tabTo(page, row(page, "one.example"));
  await page.keyboard.press("Enter");
  await tabTo(page, siteBox(page));
  await page.keyboard.press("Control+a");
  await page.keyboard.type("uno.example");
  await page.keyboard.press("Enter");
  await expect(row(page, "uno.example")).toBeFocused();

  await page.keyboard.press("Enter");
  await tabTo(page, button(page, "Move down"));
  await page.keyboard.press("Enter");
  await expect(status(page, "Rule moved.")).toBeVisible();
  await focusShows(page);
  await page.keyboard.press("Escape");
  await expect(row(page, "uno.example")).toBeFocused();

  await page.keyboard.press("Enter");
  await tabTo(page, button(page, "Delete"));
  await page.keyboard.press("Enter");
  await expect(status(page, "Rule deleted.")).toBeVisible();
  await expect(row(page, "two.example")).toBeFocused();
  await tabTo(page, undo(page));
  await page.keyboard.press("Enter");
  await expect(undo(page)).toHaveCount(0);
  await expect(row(page, "uno.example")).toBeFocused();

  await tabTo(page, chip(page, "Reviews"));
  await page.keyboard.press("ArrowRight");
  await expect(status(page, "Order saved.")).toBeVisible();
  await expect.poll(() => chips(page)).toEqual(["Claude", "Reviews", "Other tabs", "Dormant"]);
  await expect(chip(page, "Reviews")).toBeFocused();
  await tabTo(page, undo(page));
  await page.keyboard.press("Enter");
  await expect.poll(() => chips(page)).toEqual(["Reviews", "Claude", "Other tabs", "Dormant"]);
  await focusShows(page);
});

test("the message sits at the bottom of the window, clear of whatever is focused", async ({
  context,
  origin,
}) => {
  const page = await openRules(context, origin);
  await page.setViewportSize({ width: 1280, height: 1000 });
  await joins(page).click();
  const message = status(page, "Links join the group.");
  await expect(message).toBeVisible();
  const box = (await message.boundingBox())!;
  expect(box.y + box.height).toBeGreaterThan(1000 - 60);

  await page.setViewportSize({ width: 1280, height: 400 });
  await seed(page, {
    rules: Array.from({ length: 8 }, (_, at) => siteRule(`r${at}`, `${at}.example`)),
  });
  await expect(rows(page)).toHaveCount(8);
  await newRule(page).focus();
  for (let presses = 0; presses < 12; presses++) {
    await page.keyboard.press("Tab");
    const isOnView = await page.evaluate(() => {
      const focused = document.activeElement!;
      const { x, y, width, height } = focused.getBoundingClientRect();
      return focused.contains(document.elementFromPoint(x + width / 2, y + height / 2));
    });
    expect(isOnView, `after ${presses + 1} presses`).toBe(true);
  }
});

test("deleting the only rule leaves the focus on view", async ({ context, origin }) => {
  const page = await openRules(context, origin, { rules: [siteRule("one", "one.example")] });
  await row(page, "one.example").press("Enter");
  await button(page, "Delete").press("Enter");

  await expect(rows(page)).toHaveCount(0);
  await expect(newRule(page)).toBeFocused();
});

test("a rule with no value, or nothing to do, isn't saved", async ({ context, origin }) => {
  const page = await openRules(context, origin);

  for (const site of ["", "acme.example"]) {
    await newRule(page).click();
    await button(page, "Start blank").click();
    if (site) await siteBox(page).fill(site);
    else await choose(page, "Add an action", "Close it after");
    await done(page).click();

    await expect(done(page)).toHaveCount(0);
    await expect(rows(page)).toHaveCount(0);
    await expect(undo(page)).toHaveCount(0);
    await focusShows(page);
    expect((await stored(page)).rules).toEqual([]);
  }
});

test("a rule started from a tab has its address", async ({ context, origin }) => {
  await visit(context, "acme.example/pay/471", "Pay 471");
  const page = await openRules(context, origin);

  await newRule(page).click();
  await expect(page.getByRole("heading", { name: "Start from a tab" })).toBeVisible();
  await page.getByRole("button", { name: /Pay 471/ }).click();
  await expect(button(page, "anything")).toBeVisible();
  await done(page).click();

  await expect(row(page, "acme.example/pay/*")).toBeFocused();
  await expect(status(page, "Rule saved.")).toBeVisible();
  expect(await values(page)).toEqual(["acme.example/pay/*"]);
});

test("the address opens the right editor, and is then cleared", async ({ context, origin }) => {
  await visit(context, "acme.example/pay/471", "Pay 471");
  const first = await openRules(context, origin, { rules: TWO_RULES });
  const key = await first.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("layby");
      request.onsuccess = () => resolve(request.result);
    });
    const all = database.transaction("tabs").objectStore("tabs").getAll();
    await new Promise((resolve) => (all.onsuccess = resolve));
    database.close();
    return (all.result as { key: string; url: string }[]).find(({ url }) =>
      url.endsWith("/pay/471"),
    )!.key;
  });
  const goTo = (page: Page, hash: string) =>
    page.evaluate((next) => {
      location.hash = next;
    }, hash);
  const hashOf = (page: Page) => page.evaluate(() => location.hash);

  const page = await context.newPage();
  await page.goto(`${origin}/rules.html#rule=two`);
  await expect(siteBox(page)).toHaveValue("two.example");
  await expect.poll(() => hashOf(page)).toBe("");

  await goTo(page, "#rule=one");
  await expect(siteBox(page)).toHaveValue("one.example");
  await expect(done(page)).toHaveCount(1);
  await expect.poll(() => hashOf(page)).toBe("");

  await goTo(page, `#tab=${key}`);
  await expect(button(page, "anything")).toBeVisible();
  await expect.poll(() => hashOf(page)).toBe("");

  for (const unknown of ["#rule=nothing", "#tab=nothing"]) {
    const plain = await context.newPage();
    await plain.goto(`${origin}/rules.html${unknown}`);
    await expect(newRule(plain)).toBeVisible();
    await expect.poll(() => hashOf(plain)).toBe("");
    await expect(done(plain)).toHaveCount(0);
    await expect(plain.getByRole("heading", { name: "Start from a tab" })).toHaveCount(0);
  }
});

test("a change in another window shows without a reload", async ({ context, origin }) => {
  const page = await openRules(context, origin);
  const other = await openRules(context, origin);

  await seed(other, { ...WITH_GROUPS, rules: TWO_RULES });
  await nav(other, "Closing").click();
  await choose(other, "Go dormant after", "20 minutes");

  await expect(rows(page)).toHaveCount(2);
  await expect.poll(() => chips(page)).toEqual(["Reviews", "Claude", "Other tabs", "Dormant"]);
  await expect(anyOther(page)).toContainText("dormant after 20 minutes");

  await nav(other, "Rules").click();
  await chip(other, "Claude").press("ArrowLeft");
  await expect.poll(() => chips(page)).toEqual(["Claude", "Reviews", "Other tabs", "Dormant"]);
});

test("closes after always stays longer than dormant after", async ({ context, origin }) => {
  const page = await openPane(context, origin, "Closing");
  const dormant = dropdown(page, "Go dormant after");
  const closes = dropdown(page, "Close after");
  const offered = async () => {
    await closes.click();
    await expect(page.getByRole("option").first()).toBeVisible();
    const options = await page.getByRole("option").allTextContents();
    await page.keyboard.press("Escape");
    return options;
  };

  await choose(page, "Go dormant after", "1 day");
  await expect(status(page, "Dormant time saved.")).toBeVisible();
  await expect(closes).toHaveText("3 days");

  await choose(page, "Go dormant after", "3 days");
  await expect(closes).toHaveText("2 weeks");
  expect(await offered()).toEqual(["2 weeks", "never"]);
  await undoLast(page);
  await expect(dormant).toHaveText("1 day");
  await expect(closes).toHaveText("3 days");

  await choose(page, "Go dormant after", "2 weeks");
  await expect(closes).toHaveText("never");
  expect(await offered()).toEqual(["never"]);

  await choose(page, "Go dormant after", "never");
  await expect(dormant).toHaveText("never");
  expect(await offered()).toEqual([
    "20 minutes",
    "2 hours",
    "12 hours",
    "1 day",
    "3 days",
    "2 weeks",
    "never",
  ]);
  await choose(page, "Close after", "20 minutes");
  await expect
    .poll(async () => {
      const { dormantAfter, closeAfter } = await stored(page);
      return [dormantAfter, closeAfter];
    })
    .toEqual([null, 20 * 60_000]);
});

test("any other tab says when such tabs close, and Change goes to where that's set", async ({
  context,
  origin,
}) => {
  await visit(context, "one.example/a", "Matched");
  const page = await openRules(context, origin, { rules: [siteRule("one", "one.example")] });
  await expect(anyOther(page)).toContainText("closes after 3 days");
  await expect(row(page, "one.example")).toContainText("1 open");

  await anyOther(page).getByRole("button", { name: "Change" }).press("Enter");

  await expect(page.getByRole("heading", { name: "Closing", exact: true })).toBeFocused();
  await expect(dropdown(page, "Close after")).toHaveText("3 days");
});

test("the links setting is saved at once, with undo", async ({ context, origin }) => {
  const page = await openRules(context, origin);
  const box = joins(page);

  await box.click();
  await expect(status(page, "Links join the group.")).toBeVisible();
  await expect(box).toBeChecked();
  expect((await stored(page)).linksJoinGroup).toBe(true);
  await undoLast(page);
  await expect(box).not.toBeChecked();
});

test("a chip moved by drag or by arrow keys is saved", async ({ context, origin }) => {
  const page = await openRules(context, origin, WITH_GROUPS);
  const order = async () => (await stored(page)).order;

  await chip(page, "Claude").dragTo(chip(page, "Reviews"));
  await expect(status(page, "Order saved.")).toBeVisible();
  await expect.poll(order).toEqual(["c", "r", "other", "dormant"]);
  await page.reload();
  await expect.poll(() => chips(page)).toEqual(["Claude", "Reviews", "Other tabs", "Dormant"]);

  await chip(page, "Claude").press("ArrowRight");
  await expect.poll(order).toEqual(["r", "c", "other", "dormant"]);
});

test("Rules opens first, with the tab rules and their order", async ({ context, origin }) => {
  const page = await openRules(context, origin);

  await expect(nav(page, "Rules")).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading")).toHaveText(["Layby", "Rules", "Tabs", "Tab order"]);
  await expect(page.getByText("If two rules disagree, the higher one wins.")).toBeVisible();
  await expect(page.locator("[data-tabs]").getByRole("listitem").first()).toContainText(
    "Any other tab",
  );
  await expect(rows(page)).toHaveCount(0);
  await expect(newRule(page)).toBeVisible();
  await expect(page.getByText(/Close these sooner|Any other link/)).toHaveCount(0);
});

const linksOn = (page: Page) =>
  page.evaluate(
    async () =>
      (await chrome.storage.local.get<{ settings: { linksOn?: boolean } }>("settings")).settings
        .linksOn,
  );

const INSTALL =
  "curl -fsSL https://github.com/mayberuk/layby/releases/latest/download/install.sh | sh";

test("with no helper, turning links on shows the install command and Cancel goes back", async ({
  context,
  origin,
}) => {
  const page = await openPane(context, origin, "Links");
  const links = page.locator("[data-links]");

  await linking(page).click();
  await expect(links.getByRole("heading", { name: "First, install the helper" })).toBeVisible();
  await expect(links.getByText(INSTALL)).toBeVisible();
  await expect(button(page, "Check now")).toBeVisible();
  await button(page, "Cancel").click();

  await expect(linking(page)).not.toBeChecked();
  await expect(button(page, "Check now")).toHaveCount(0);
  expect(await linksOn(page)).toBeUndefined();
});

test("with a helper, links turn on and off, and the rules stay", async ({ context, origin }) => {
  const page = await openPane(context, origin, "Links", { rules: TWO_RULES });
  await noHelper(page);
  await page.evaluate(async () => {
    await chrome.storage.session.set({ profiles: { helper: "here", others: [] } });
    new BroadcastChannel("layby").postMessage("profiles");
  });

  await linking(page).click();
  await button(page, "Turn on without the card").click();
  await expect(button(page, "New link rule")).toBeVisible();
  await expect.poll(() => linksOn(page)).toBe(true);
  await linking(page).click();

  await expect(linking(page)).not.toBeChecked();
  await expect.poll(() => linksOn(page)).toBe(false);
  expect(await values(page)).toEqual(["one.example", "two.example"]);
});

test("link setup advances to the website access step when the helper answers", async ({
  context,
  origin,
}) => {
  const page = await openPane(context, origin, "Links");
  await noHelper(page);
  await linking(page).click();
  await expect(button(page, "Check now")).toBeVisible();

  await page.evaluate(async () => {
    await chrome.storage.session.set({ profiles: { helper: "here", others: [] } });
    new BroadcastChannel("layby").postMessage("profiles");
  });

  await expect(
    page.getByRole("heading", { name: "Chrome will ask about all your websites" }),
  ).toBeVisible();
  await expect(button(page, "Check now")).toHaveCount(0);
  expect(await linksOn(page)).toBeUndefined();
  await button(page, "Turn on without the card").click();

  await expect.poll(() => linksOn(page)).toBe(true);
  await expect(button(page, "New link rule")).toBeVisible();
});

test("the install command checks for the helper every 3 seconds, and on Check now", async ({
  context,
  origin,
}) => {
  await context.addInitScript(() => {
    const state = globalThis as unknown as { connects: number };
    state.connects = 0;
    const real = chrome.runtime.sendMessage.bind(chrome.runtime) as (
      m: unknown,
    ) => Promise<unknown>;
    chrome.runtime.sendMessage = ((message: { do: string }) => {
      if (message.do === "connect") state.connects++;
      return real(message);
    }) as typeof chrome.runtime.sendMessage;
  });
  const page = await openPane(context, origin, "Links");
  const connects = () =>
    page.evaluate(() => (globalThis as unknown as { connects: number }).connects);

  await page.clock.install();
  await linking(page).click();
  await expect(button(page, "Check now")).toBeVisible();
  await page.clock.pauseAt(Date.now() + 10_000);

  let before = await connects();
  await page.clock.runFor(3_000);
  expect(await connects()).toBe(before + 1);
  await page.clock.runFor(3_000);
  expect(await connects()).toBe(before + 2);

  await button(page, "Check now").click();
  expect(await connects()).toBe(before + 3);

  await button(page, "Cancel").click();
  await expect(button(page, "Check now")).toHaveCount(0);
  before = await connects();
  await page.clock.runFor(9_000);
  expect(await connects()).toBe(before);
});

test("links turn on when the helper answers while an edit is still being saved", async ({
  context,
  origin,
}) => {
  await controlEdits(context);
  const page = await openPane(context, origin, "Links");
  await noHelper(page);
  await linking(page).click();
  await expect(button(page, "Check now")).toBeVisible();

  await page.evaluate(() => {
    (globalThis as unknown as Edits).held = true;
  });
  await nav(page, "Rules").click();
  await joins(page).click();
  await expect
    .poll(() => page.evaluate(() => (globalThis as unknown as Edits).waiting.length))
    .toBe(1);
  await nav(page, "Links").click();
  await page.evaluate(async () => {
    await chrome.storage.session.set({ profiles: { helper: "here", others: [] } });
    new BroadcastChannel("layby").postMessage("profiles");
  });
  await button(page, "Turn on without the card").click();
  await expect(button(page, "Check now")).toHaveCount(0);
  expect(await linksOn(page)).toBeUndefined();
  await page.evaluate(() => {
    const state = globalThis as unknown as Edits;
    state.held = false;
    for (const send of state.waiting.splice(0)) send();
  });

  await expect.poll(() => linksOn(page)).toBe(true);
  await expect(button(page, "New link rule")).toBeVisible();
  expect((await stored(page)).linksJoinGroup).toBe(true);
});

test("rules.html#links puts the focus on the links section, and is then cleared", async ({
  context,
  origin,
}) => {
  const page = await context.newPage();
  await page.goto(`${origin}/rules.html#links`);

  await expect(page.locator("[data-links]")).toBeFocused();
  await expect.poll(() => page.evaluate(() => location.hash)).toBe("");
});

test("with links on and no helper, the page says so and keeps the link rules", async ({
  context,
  origin,
}) => {
  const rule = {
    ...siteRule("keebs", "keebshop.example"),
    when: "link",
    then: { profile: "home" },
  };
  const page = await openRules(context, origin, { rules: [rule] });
  await page.evaluate(async () => {
    const { settings } = await chrome.storage.local.get<{ settings: object }>("settings");
    await chrome.storage.local.set({ settings: { ...settings, linksOn: true } });
    new BroadcastChannel("layby").postMessage("settings");
  });
  await nav(page, "Links").click();
  const links = page.locator("[data-links]");

  await expect(links.getByRole("status")).toContainText("The helper isn’t answering.");
  await expect(links.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.locator("[data-link-rules] [data-rule]")).toContainText("keebshop.example");
});

test("while the rules are loading only the heading shows", async ({ context, origin }) => {
  const holder = await openRules(context, origin);
  await holdReads(holder);
  const page = await context.newPage();
  await page.goto(`${origin}/rules.html`);

  await expect(page.getByRole("heading")).toHaveText(["Layby"]);
  await expect(page.getByRole("listitem")).toHaveCount(0);
  await expect(newRule(page)).toHaveCount(0);
  await release(holder);
  await expect(newRule(page)).toBeVisible();
});

for (const [what, part] of [
  ["the settings can't be read", "storage"],
  ["the background code is missing", "background"],
] as const) {
  test(`when ${what} it says so, and Try again reads them again`, async ({ context, origin }) => {
    const page = await context.newPage();
    await page.addInitScript((broken) => {
      const state = globalThis as unknown as { isBroken: boolean };
      state.isBroken = true;
      const api = (broken === "storage" ? chrome.storage.local : chrome.runtime) as unknown as {
        [name: string]: (...args: unknown[]) => Promise<unknown>;
      };
      const name = broken === "storage" ? "get" : "sendMessage";
      const real = api[name]!.bind(api);
      api[name] = (...args) =>
        state.isBroken ? Promise.reject(new Error("Gone.")) : real(...args);
    }, part);
    await page.goto(`${origin}/rules.html`);

    await expect(page.getByRole("alert")).toHaveText("Layby couldn’t read your rules.");
    await expect(newRule(page)).toHaveCount(0);
    // In one step, because a change announced meanwhile would read again and remove the button.
    await button(page, "Try again").evaluate((tryAgain: HTMLElement) => {
      (globalThis as unknown as { isBroken: boolean }).isBroken = false;
      tryAgain.click();
    });

    await expect(newRule(page)).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await focusShows(page);
  });
}

test("a failed save says why and keeps the editor and its draft", async ({ context, origin }) => {
  const page = await context.newPage();
  await page.addInitScript(() => {
    const state = globalThis as unknown as { answer: string; unanswered: number };
    state.unanswered = 0;
    const real = chrome.runtime.sendMessage.bind(chrome.runtime) as (
      m: unknown,
    ) => Promise<unknown>;
    chrome.runtime.sendMessage = ((message: { do: string }) => {
      if (message.do !== "edit" || !state.answer) return real(message);
      if (state.answer === "never") {
        state.unanswered++;
        return new Promise(() => {});
      }
      return state.answer === "lost"
        ? Promise.reject(new Error("No answer."))
        : Promise.resolve({ ok: false, problem: "not-saved" });
    }) as typeof chrome.runtime.sendMessage;
  });
  const answer = (how: string) =>
    page.evaluate((next) => {
      (globalThis as unknown as { answer: string }).answer = next;
    }, how);
  await page.goto(`${origin}/rules.html`);
  await expect(newRule(page)).toBeVisible();
  await seed(page, { rules: TWO_RULES });
  await row(page, "one.example").click();
  await siteBox(page).fill("uno.example");

  await answer("refused");
  await done(page).click();
  await expect(status(page, "That couldn’t be saved, so nothing changed.")).toBeVisible();
  await expect(siteBox(page)).toHaveValue("uno.example");

  await page.clock.install();
  await answer("never");
  await done(page).click();
  await expect
    .poll(() => page.evaluate(() => (globalThis as unknown as { unanswered: number }).unanswered))
    .toBe(1);
  await page.clock.fastForward(10_000);
  await expect(status(page, "That didn’t work. Try again.")).toBeVisible();
  await expect(siteBox(page)).toHaveValue("uno.example");

  await answer("refused");
  await done(page).click();
  await expect(status(page, "That couldn’t be saved, so nothing changed.")).toBeVisible();

  await answer("lost");
  await done(page).click();
  await expect(status(page, "That didn’t work. Try again.")).toBeVisible();
  await expect(siteBox(page)).toHaveValue("uno.example");

  await row(page, "two.example").click();
  await expect(siteBox(page)).toHaveValue("uno.example");
  await button(page, "Delete").click();
  await expect(siteBox(page)).toHaveValue("uno.example");
  expect(await values(page)).toEqual(["one.example", "two.example"]);

  await answer("");
  await row(page, "two.example").click();
  await expect(siteBox(page)).toHaveValue("two.example");
  await expect.poll(() => values(page)).toEqual(["uno.example", "two.example"]);
});

test("a draft is kept while another window changes or deletes its rule", async ({
  context,
  origin,
}) => {
  const page = await openRules(context, origin, { rules: TWO_RULES });
  const other = await openRules(context, origin);

  await row(page, "one.example").click();
  await siteBox(page).fill("mine.example");
  await seed(other, { rules: [siteRule("one", "theirs.example"), TWO_RULES[1]] });
  await expect(siteBox(page)).toHaveValue("mine.example");
  await done(page).click();
  await expect.poll(() => values(page)).toEqual(["mine.example", "two.example"]);

  await row(page, "two.example").click();
  await siteBox(page).fill("kept.example");
  await seed(other, { rules: [siteRule("one", "mine.example")] });
  await expect(rows(page)).toHaveCount(1);
  await expect(siteBox(page)).toHaveValue("kept.example");
  await done(page).click();
  await expect.poll(() => values(page)).toEqual(["kept.example", "mine.example"]);
});

test("opening another rule doesn't undo a newer change to an untouched one", async ({
  context,
  origin,
}) => {
  const page = await openRules(context, origin, { rules: TWO_RULES });
  await row(page, "one.example").click();
  await seed(page, { rules: [siteRule("one", "theirs.example"), TWO_RULES[1]] });
  await expect.poll(() => values(page)).toEqual(["theirs.example", "two.example"]);

  await row(page, "two.example").click();

  await expect(siteBox(page)).toHaveValue("two.example");
  await expect(row(page, "theirs.example")).toBeVisible();
  expect(await values(page)).toEqual(["theirs.example", "two.example"]);
});

test("Done on an untouched rule doesn't undo a newer change to it, or bring it back", async ({
  context,
  origin,
}) => {
  const page = await openRules(context, origin, { rules: TWO_RULES });
  await row(page, "one.example").click();
  // The second rule's row shows when the page has heard of the change.
  await seed(page, {
    rules: [siteRule("one", "theirs.example"), siteRule("two", "heard.example")],
  });
  await expect(row(page, "heard.example")).toBeVisible();
  await done(page).click();
  await expect(row(page, "theirs.example")).toBeFocused();
  expect(await values(page)).toEqual(["theirs.example", "heard.example"]);

  await row(page, "theirs.example").click();
  await siteBox(page).fill("typed.example");
  await seed(page, { rules: [siteRule("two", "alone.example")] });
  await expect(row(page, "alone.example")).toBeVisible();
  await siteBox(page).fill("theirs.example");
  await done(page).click();
  await expect(done(page)).toHaveCount(0);
  await expect(rows(page)).toHaveCount(1);
  expect(await values(page)).toEqual(["alone.example"]);
});

test("Done on an untouched group name doesn't undo a rename made elsewhere", async ({
  context,
  origin,
}) => {
  const rules = [{ ...siteRule("one", "one.example"), then: { group: "r" } }, TWO_RULES[1]!];
  const page = await openRules(context, origin, { ...WITH_GROUPS, rules });
  await row(page, "one.example").click();
  await button(page, "Rename").click();
  await seed(page, {
    groups: [{ ...GROUPS[0]!, name: "Renamed" }, GROUPS[1]],
    rules: [rules[0], siteRule("two", "heard.example")],
  });
  await expect(row(page, "heard.example")).toBeVisible();

  await done(page).click();

  await expect(done(page)).toHaveCount(0);
  await expect(row(page, "one.example")).toContainText("Renamed");
});

test("Undo goes once a change made elsewhere has ended it", async ({ context, origin }) => {
  const page = await openRules(context, origin, { rules: TWO_RULES });
  const other = await openRules(context, origin);
  const links = joins;
  await links(page).click();
  await expect(undo(page)).toBeVisible();

  await links(other).click();

  await expect(undo(other)).toBeVisible();
  await expect(undo(page)).toHaveCount(0);
  await undoLast(other);
  await expect(links(page)).toBeChecked();
});

type Edits = { held?: boolean; refused?: boolean; waiting: (() => void)[] };

/** Keeps back the answer to every edit while `held` is set, and refuses them while `refused` is. */
async function controlEdits(context: BrowserContext) {
  await context.addInitScript(() => {
    const state = globalThis as unknown as Edits;
    state.waiting = [];
    const real = chrome.runtime.sendMessage.bind(chrome.runtime) as (
      m: unknown,
    ) => Promise<unknown>;
    chrome.runtime.sendMessage = ((message: { do: string }) => {
      if (message.do !== "edit") return real(message);
      if (state.refused) return Promise.resolve({ ok: false, problem: "not-saved" });
      if (!state.held) return real(message);
      return new Promise<unknown>((resolve) => state.waiting.push(() => resolve(real(message))));
    }) as typeof chrome.runtime.sendMessage;
  });
}

test("saving in turn: a group called Done isn't taken for the Done button", async ({
  context,
  origin,
}) => {
  const grouped = { ...siteRule("one", "one.example"), then: { group: "d" } };
  const page = await openRules(context, origin, {
    groups: [{ id: "d", name: "Done", color: "green" }],
    order: ["d", "other", "dormant"],
    rules: [grouped, TWO_RULES[1]],
  });

  await row(page, "one.example").click();
  await siteBox(page).fill("uno.example");
  await row(page, "two.example").click();

  await expect(siteBox(page)).toHaveValue("two.example");
  await expect.poll(() => values(page)).toEqual(["uno.example", "two.example"]);
});

test("saving in turn: a change made while another is unanswered is saved after it", async ({
  context,
  origin,
}) => {
  await controlEdits(context);
  const page = await openRules(context, origin, { ...WITH_GROUPS, rules: TWO_RULES });
  await row(page, "one.example").click();
  await siteBox(page).fill("uno.example");

  await page.evaluate(() => {
    (globalThis as unknown as Edits).held = true;
  });
  await joins(page).click();
  await chip(page, "Claude").press("ArrowLeft");
  await done(page).click();
  await page.evaluate(() => {
    const state = globalThis as unknown as Edits;
    state.held = false;
    for (const send of state.waiting.splice(0)) send();
  });

  await expect(done(page)).toHaveCount(0);
  await expect
    .poll(async () => {
      const { linksJoinGroup, order } = await stored(page);
      return [linksJoinGroup, order[0], (await values(page))[0]];
    })
    .toEqual([true, "c", "uno.example"]);
});

test("saving in turn: chip moves and limits made before the first is shown are all kept", async ({
  context,
  origin,
}) => {
  await controlEdits(context);
  const page = await openRules(context, origin, WITH_GROUPS);
  await page.evaluate(() => {
    (globalThis as unknown as Edits).held = true;
  });
  await chip(page, "Claude").press("ArrowLeft");
  await chip(page, "Dormant").press("ArrowLeft");
  await nav(page, "Closing").click();
  await choose(page, "Go dormant after", "1 day");
  await choose(page, "Close after", "2 weeks");
  await page.evaluate(() => {
    const state = globalThis as unknown as Edits;
    state.held = false;
    for (const send of state.waiting.splice(0)) send();
  });

  await expect
    .poll(async () => {
      const { order, dormantAfter, closeAfter } = await stored(page);
      return { order, dormantAfter, closeAfter };
    })
    .toEqual({ order: ["c", "r", "dormant", "other"], dormantAfter: DAY, closeAfter: 14 * DAY });
});

test("closed tabs that can't be read leave the page and a new rule's draft as they were", async ({
  context,
  origin,
}) => {
  const page = await openRules(context, origin, { rules: TWO_RULES });
  await page.evaluate(() => {
    const real = Reflect.get(IDBIndex.prototype, "getAll") as IDBIndex["getAll"];
    IDBIndex.prototype.getAll = function (this: IDBIndex, ...args) {
      if (this.name !== "closedAt") return real.apply(this, args);
      // Answers only when the test refuses it, so that the draft is typed first.
      return new Promise((_, reject) => {
        (globalThis as unknown as { refuse: () => void }).refuse = () => reject(new Error("Gone."));
      }) as unknown as IDBRequest;
    };
  });
  await newRule(page).click();
  await button(page, "Start blank").click();
  await siteBox(page).fill("acme.example");
  await choose(page, "Add an action", "Close it after");

  const warned = page.waitForEvent("console", (message) =>
    message.text().startsWith("Layby couldn't read its records."),
  );
  await page.evaluate(() => (globalThis as unknown as { refuse: () => void }).refuse());
  await warned;

  await expect(siteBox(page)).toHaveValue("acme.example");
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await values(page)).toEqual(["one.example", "two.example"]);
  await done(page).click();
  await expect.poll(() => values(page)).toEqual(["acme.example", "one.example", "two.example"]);
});

test("saving in turn: a failed save keeps a draft whose rule another window changed", async ({
  context,
  origin,
}) => {
  await controlEdits(context);
  const page = await openRules(context, origin, { rules: TWO_RULES });
  await row(page, "one.example").click();
  await siteBox(page).fill("uno.example");
  // The second rule's row shows when the page has heard of the change.
  await seed(page, {
    rules: [siteRule("one", "other.example"), siteRule("two", "heard.example")],
  });
  await expect(row(page, "heard.example")).toBeVisible();

  await page.evaluate(() => {
    (globalThis as unknown as Edits).refused = true;
  });
  await row(page, "heard.example").click();

  await expect(status(page, "That couldn’t be saved, so nothing changed.")).toBeVisible();
  await expect(siteBox(page)).toHaveValue("uno.example");
});

test("saving in turn: opening another rule keeps a change that took the untouched rule's group", async ({
  context,
  origin,
}) => {
  const page = await openRules(context, origin, {
    ...WITH_GROUPS,
    rules: [{ ...siteRule("one", "one.example"), then: { group: "r" } }, TWO_RULES[1]],
  });
  await row(page, "one.example").click();
  // As renaming "Reviews" to "Claude" in another window leaves it.
  await seed(page, {
    groups: [GROUPS[1]],
    order: ["c", "other", "dormant"],
    rules: [
      { ...siteRule("one", "one.example"), then: { group: "c" } },
      siteRule("two", "heard.example"),
    ],
  });
  await expect(row(page, "heard.example")).toBeVisible();

  await row(page, "heard.example").click();

  await expect(siteBox(page)).toHaveValue("heard.example");
  await expect(row(page, "one.example")).toContainText("Claude");
});

test("a slow pattern over 10,000 closed tabs leaves the page taking typing", async ({
  context,
  origin,
}) => {
  const page = await openRules(context, origin);
  await putClosed(
    page,
    Array.from({ length: 10_000 }, (_, at) => ({
      url: `https://acme.example/${at}`,
      title: `${"a".repeat(40)}! ${at}`,
      closedAt: at + 1,
    })),
  );
  await newRule(page).click();
  await button(page, "Start blank").click();
  await choose(page, "What to look at", "title matches regex");
  const box = page.getByRole("textbox", { name: "Value for “title matches regex”" });

  await box.pressSequentially("^(a+)+$");
  await box.pressSequentially("|typed");

  await expect(box).toHaveValue("^(a+)+$|typed");
});

test.describe("from the popup", () => {
  const address = (title: string) => `data:text/html,<title>${title}</title>`;
  const openRows = (popup: Page) => popup.locator("[data-row]");
  const results = (popup: Page) => popup.locator("li:not([aria-hidden])");
  const search = (popup: Page) =>
    popup.getByRole("textbox", { name: "Find any tab, open or closed" });
  const current = (popup: Page) => popup.getByRole("region", { name: "Current tab" });
  const create = (popup: Page, title: string) =>
    popup.evaluate(
      async (url) => (await chrome.tabs.create({ url, active: false })).id!,
      address(title),
    );
  const isSavedInFront = (popup: Page, id: number) =>
    popup.evaluate(async (tabId) => {
      const settled = <T>(request: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      const database = await settled(indexedDB.open("layby"));
      const rows = await settled(database.transaction("tabs").objectStore("tabs").getAll());
      database.close();
      return rows.some((row) => row.tabId === tabId && row.active);
    }, id);
  // The popup names the current tab from Chrome, which can be before the switch is saved.
  const activate = async (popup: Page, id: number) => {
    await popup.evaluate((tab) => chrome.tabs.update(tab, { active: true }), id);
    await expect.poll(() => isSavedInFront(popup, id)).toBe(true);
  };

  async function openPopup(context: BrowserContext, origin: string) {
    const popup = await context.newPage();
    await popup.goto(`${origin}/popup.html`);
    const birch = await create(popup, "Birch notes");
    await activate(popup, birch);
    await expect(current(popup)).toContainText("Birch notes");
    return popup;
  }

  test("tabs with one address are each listed, and 101 matches load after 100", async ({
    context,
    origin,
  }) => {
    const popup = await openPopup(context, origin);
    await create(popup, "Twin page");
    await create(popup, "Twin page");
    await expect(openRows(popup).filter({ hasText: "Twin page" })).toHaveCount(2);

    const closed = (word: string, count: number) =>
      Array.from({ length: count }, (_, at) => ({
        url: `https://acme.example/${word}`,
        title: `${word} entry`,
        closedAt: at + 1,
      }));
    await putClosed(popup, [...closed("hundred", 100), ...closed("over", 101)]);

    await search(popup).fill("hundred");
    await expect(results(popup)).toHaveCount(100);
    await expect(popup.locator("li[aria-hidden]")).toHaveCount(0);

    await search(popup).fill("over");
    await expect(results(popup)).toHaveCount(100);
    await popup.locator("li[aria-hidden]").scrollIntoViewIfNeeded();
    await expect(results(popup)).toHaveCount(101);
  });

  test("a search result changes from Open to Closed as its tab closes", async ({
    context,
    origin,
  }) => {
    const popup = await openPopup(context, origin);
    const id = await create(popup, "Delta plan");
    await search(popup).fill("delta");
    await expect(results(popup)).toHaveText([/Delta plan.*Open$/]);

    await popup.evaluate((tab) => chrome.tabs.remove(tab), id);

    await expect(results(popup)).toHaveText([/Delta plan.*Closed$/]);
  });

  test("an open tab is found by its address alone", async ({ context, origin }) => {
    await visit(context, "acme.example/zebra", "Delta plan");
    const popup = await openPopup(context, origin);

    await search(popup).fill("zebra");

    await expect(results(popup)).toHaveText([/Delta plan.*Open$/]);
  });

  test("a newer search typed while the closed tabs are read decides the results", async ({
    context,
    origin,
  }) => {
    const popup = await openPopup(context, origin);
    await putClosed(popup, [
      { url: "https://acme.example/1", title: "Amber ledger", closedAt: 1 },
      { url: "https://acme.example/2", title: "Birch ledger", closedAt: 2 },
    ]);
    await holdReads(popup);

    await search(popup).fill("amber");
    await search(popup).fill("birch");
    await release(popup);

    await expect(results(popup)).toHaveText([/Birch notes.*Open$/, /Birch ledger.*Closed$/]);
  });

  test("choosing a tab that isn't in front in another window goes to it", async ({
    context,
    origin,
  }) => {
    const popup = await openPopup(context, origin);
    const home = await popup.evaluate(async () => (await chrome.windows.getCurrent()).id!);
    const far = await popup.evaluate(
      async (urls) => (await chrome.windows.create({ url: urls }))!.id!,
      [address("Far front"), address("Far behind")],
    );
    await popup.evaluate((id) => chrome.windows.update(id, { focused: true }), home);

    await openRows(popup).filter({ hasText: "Far behind" }).click();

    await expect
      .poll(() =>
        popup.evaluate(async () => {
          const last = await chrome.windows.getLastFocused({ populate: true });
          return [last.id, last.tabs?.find((tab) => tab.active)?.title];
        }),
      )
      .toEqual([far, "Far behind"]);
  });

  test("while the tabs are read only the search box and the gear show", async ({
    context,
    origin,
  }) => {
    const holder = await openPopup(context, origin);
    await holdReads(holder);
    const popup = await context.newPage();
    await popup.goto(`${origin}/popup.html`);

    await expect(search(popup)).toBeVisible();
    await expect(openRows(popup)).toHaveCount(0);
    await expect(popup.getByRole("button")).toHaveCount(1);
    await expect(popup.getByRole("button", { name: "Settings" })).toBeVisible();
    await expect(popup.getByRole("alert")).toHaveCount(0);
    await release(holder);
    await expect(popup.getByRole("button", { name: /Closed tabs/ })).toBeVisible();
  });

  test("Enter with two matches chooses the one used last", async ({ context, origin }) => {
    const popup = await openPopup(context, origin);
    const home = await create(popup, "Home");
    for (const name of ["Elm two", "Elm one"]) {
      await activate(popup, await create(popup, name));
      await expect(current(popup)).toContainText(name);
    }
    await activate(popup, home);
    await expect(current(popup)).toContainText("Home");

    await search(popup).fill("elm");
    await expect(results(popup)).toHaveText([/Elm one/, /Elm two/]);
    await popup.keyboard.press("Enter");

    await expect
      .poll(() =>
        popup.evaluate(async () => {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          return tab?.title;
        }),
      )
      .toBe("Elm one");
  });

  test("the arrows reach a closed result below the open ones", async ({ context, origin }) => {
    const popup = await openPopup(context, origin);
    await putClosed(popup, [{ url: "https://acme.example/2", title: "Birch ledger", closedAt: 2 }]);
    await search(popup).fill("birch");
    await expect(openRows(popup)).toHaveCount(2);

    await popup.keyboard.press("ArrowDown");
    await popup.keyboard.press("ArrowDown");

    await expect(openRows(popup).filter({ hasText: "Birch ledger" })).toBeFocused();
  });
});
