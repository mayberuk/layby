import type { BrowserContext, Locator, Page } from "@playwright/test";
import { expect, test } from "./extension.ts";
import { putClosed } from "./saved.ts";

const address = (title: string) => `data:text/html,<title>${title}</title>`;

const create = (popup: Page, url: string) =>
  popup.evaluate(async (to) => (await chrome.tabs.create({ url: to, active: false })).id!, url);

const tabsAt = (popup: Page, url: string) =>
  popup.evaluate(
    async (wanted) => (await chrome.tabs.query({})).filter((tab) => tab.url === wanted).length,
    url,
  );

const button = (popup: Page, name: string) => popup.getByRole("button", { name, exact: true });
const rows = (popup: Page) => popup.locator("[data-row]");
const message = (popup: Page) => popup.getByRole("status");
const footer = (popup: Page) => popup.getByRole("button", { name: /^Closed tabs/ });
const cross = (popup: Page, title: string) => button(popup, `Remove ${title} from this list`);
const empty = (popup: Page) => popup.getByText("Tabs you or the timer close are kept here.");
const search = (popup: Page) =>
  popup.getByRole("textbox", { name: "Find any tab, open or closed" });

/** The popup in a tab of its own, with a made-up tab in front. */
async function openPopup(context: BrowserContext, origin: string) {
  const popup = await context.newPage();
  await popup.goto(`${origin}/popup.html`);
  const front = await create(popup, address("Cedar report"));
  await popup.evaluate((id) => chrome.tabs.update(id, { active: true }), front);
  await expect(popup.getByRole("region", { name: "Current tab" })).toContainText("Cedar report");
  const isPinned = () => popup.evaluate(async (id) => (await chrome.tabs.get(id)).pinned, front);
  const pin = () => popup.evaluate((id) => chrome.tabs.update(id, { pinned: true }), front);
  return { popup, isPinned, pin };
}

/** Three closed tabs, listed Alder, Birch, Elm. */
async function withClosed(popup: Page) {
  await putClosed(
    popup,
    ["Elm", "Birch", "Alder"].map((title, at) => ({
      title,
      url: `https://acme.example/${title}`,
      closedAt: (at + 1) * 1000,
    })),
  );
  await expect(footer(popup)).toHaveText("Closed tabs3");
}

/** Reaches a control with Tab alone, which shows that the keyboard can get there. */
async function tabTo(popup: Page, target: Locator) {
  await expect(target).toBeVisible();
  for (let presses = 0; presses < 40; presses++) {
    if (await target.evaluate((each) => each === document.activeElement)) return;
    await popup.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

async function press(popup: Page, target: Locator) {
  await tabTo(popup, target);
  await popup.keyboard.press("Enter");
}

/** Stands in for the background code, giving every message the same reply, or none. */
async function answerWith(popup: Page, reply: object | "nothing" | "never") {
  await popup.evaluate((given) => {
    const scope = globalThis as unknown as { asked: number; real?: unknown };
    scope.asked = 0;
    scope.real ??= chrome.runtime.sendMessage;
    chrome.runtime.sendMessage = (() => {
      scope.asked++;
      if (given === "never") return new Promise(() => {});
      return Promise.resolve(given === "nothing" ? undefined : given);
    }) as typeof chrome.runtime.sendMessage;
  }, reply);
}

test(
  "a closed tab is found by a word and reopened",
  { tag: "@smoke" },
  async ({ context, origin }) => {
    const { popup } = await openPopup(context, origin);
    const url = address("Juniper ledger");
    const id = await create(popup, url);
    // The address holds the words too, so wait for the title itself before closing.
    await expect(popup.locator('[data-row][title="Juniper ledger"]')).toBeVisible();
    await popup.evaluate((tab) => chrome.tabs.remove(tab), id);
    await expect(footer(popup)).toHaveText("Closed tabs1");

    await search(popup).fill("juniper");
    await rows(popup).filter({ hasText: "Closed" }).click();

    await expect(message(popup).filter({ hasText: "open again" })).toHaveText(
      "Juniper ledger is open again.Undo",
    );
    await expect(search(popup)).toHaveValue("");
    await expect(search(popup)).toBeFocused();
    await expect(footer(popup)).toHaveText("Closed tabs0");
    await expect.poll(() => tabsAt(popup, url)).toBe(1);
  },
);

test("pin, unpin and undo by mouse", async ({ context, origin }) => {
  const { popup, isPinned } = await openPopup(context, origin);

  await button(popup, "Pin").click();
  await expect(message(popup)).toHaveText("Pinned.Undo");
  await expect(button(popup, "Pinned")).toHaveAttribute("aria-pressed", "true");
  expect(await isPinned()).toBe(true);

  await button(popup, "Pinned").click();
  await expect(message(popup)).toHaveText("Unpinned.Undo");
  await expect(button(popup, "Pin")).toHaveAttribute("aria-pressed", "false");
  expect(await isPinned()).toBe(false);

  await button(popup, "Undo").click();
  await expect(message(popup)).toHaveCount(0);
  await expect(button(popup, "Pinned")).toBeVisible();
  expect(await isPinned()).toBe(true);
  await expect(search(popup)).toBeFocused();
});

test("pin and undo by keyboard", async ({ context, origin }) => {
  const { popup, isPinned } = await openPopup(context, origin);

  await press(popup, button(popup, "Pin"));
  await expect(message(popup)).toHaveText("Pinned.Undo");
  await expect(button(popup, "Pinned")).toBeFocused();

  await press(popup, button(popup, "Undo"));
  await expect(message(popup)).toHaveCount(0);
  await expect(search(popup)).toBeFocused();
  await expect(button(popup, "Pin")).toBeVisible();
  expect(await isPinned()).toBe(false);
});

test("unpin by keyboard", async ({ context, origin }) => {
  const { popup, isPinned, pin } = await openPopup(context, origin);
  await pin();
  await press(popup, button(popup, "Pinned"));
  await expect(message(popup)).toHaveText("Unpinned.Undo");
  expect(await isPinned()).toBe(false);
});

test("typing or changing view hides the message", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);

  await button(popup, "Pin").click();
  await expect(message(popup)).toHaveText("Pinned.Undo");
  await search(popup).fill("cedar");
  await expect(popup.getByText("Pinned.")).toHaveCount(0);

  await search(popup).fill("");
  await button(popup, "Pinned").click();
  await expect(message(popup)).toHaveText("Unpinned.Undo");
  await footer(popup).click();
  await expect(popup.getByRole("heading", { name: "Closed tabs" })).toBeVisible();
  await expect(message(popup)).toHaveCount(0);
});

test("reopening from the list by mouse, then undo", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await withClosed(popup);
  await footer(popup).click();
  await expect(rows(popup)).toHaveText([
    "AlderClosed by youReopen",
    "BirchClosed by youReopen",
    "ElmClosed by youReopen",
  ]);

  await rows(popup).filter({ hasText: "Birch" }).click();
  await expect(message(popup)).toHaveText("Birch is open again.Undo");
  await expect(footer(popup)).toHaveText("Closed tabs2");

  await button(popup, "Undo").click();
  await expect(message(popup)).toHaveCount(0);
  await expect(footer(popup)).toHaveText("Closed tabs3");
  await footer(popup).click();
  await expect(rows(popup)).toHaveText([/Alder/, /Birch/, /Elm/]);
});

test("reopening from the list by keyboard, then undo", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await withClosed(popup);

  await press(popup, footer(popup));
  await expect(button(popup, "Back to tabs")).toBeFocused();
  await press(popup, rows(popup).filter({ hasText: "Alder" }));
  await expect(message(popup)).toHaveText("Alder is open again.Undo");
  await expect(search(popup)).toBeFocused();
  await press(popup, button(popup, "Undo"));
  await expect(footer(popup)).toHaveText("Closed tabs3");
  await expect(search(popup)).toBeFocused();
});

test("reopening from search by keyboard", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await withClosed(popup);

  await popup.keyboard.type("elm");
  await expect(rows(popup)).toHaveText([/Elm.*Closed/]);
  await popup.keyboard.press("Enter");
  // The search can say nothing matches for a moment, while the tab moves between its lists.
  await expect(message(popup).filter({ hasText: "open again" })).toHaveText(
    "Elm is open again.Undo",
  );
  await expect(footer(popup)).toHaveText("Closed tabs2");
});

test("removing by mouse, then undo", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await withClosed(popup);
  await footer(popup).click();

  await cross(popup, "Birch").click();
  await expect(message(popup)).toHaveText("Birch removed.Undo");
  await expect(rows(popup)).toHaveText([/Alder/, /Elm/]);

  await button(popup, "Undo").click();
  await expect(rows(popup)).toHaveText([/Alder/, /Birch/, /Elm/]);
  await expect(message(popup)).toHaveCount(0);
});

test("removing by keyboard moves to the next cross, then to Undo", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await withClosed(popup);
  await press(popup, footer(popup));

  await press(popup, cross(popup, "Birch"));
  await expect(cross(popup, "Elm")).toBeFocused();
  await popup.keyboard.press("Enter");
  // Elm was at the bottom, so the row above is the one left to go to.
  await expect(cross(popup, "Alder")).toBeFocused();
  await popup.keyboard.press("Enter");

  await expect(button(popup, "Undo")).toBeFocused();
  await expect(message(popup)).toHaveText("Alder removed.Undo");
  await expect(empty(popup)).toBeVisible();
  await expect(button(popup, "Clear all")).toHaveCount(0);

  await popup.keyboard.press("Enter");
  await expect(rows(popup)).toHaveText([/Alder/]);
  await expect(search(popup)).toBeFocused();
});

test("focus stays on a removed row until it has left the list", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await withClosed(popup);
  await press(popup, footer(popup));
  // Says the row is removed and leaves it showing, as the list does until it's read again.
  await answerWith(popup, { ok: true, undo: "made-up" });

  await press(popup, cross(popup, "Birch"));

  // No undo of this id is saved, so the popup takes its Undo button away again.
  await expect(message(popup)).toHaveText("Birch removed.");
  await expect(cross(popup, "Birch")).toBeFocused();
});

for (const [by, use] of [
  ["mouse", (_: Page, target: Locator) => target.click()],
  ["keyboard", press],
] as const) {
  test(`clearing all by ${by}, then undo`, async ({ context, origin }) => {
    const { popup } = await openPopup(context, origin);
    await withClosed(popup);
    await use(popup, footer(popup));

    await use(popup, button(popup, "Clear all"));
    await expect(message(popup)).toHaveText("3 closed tabs cleared.Undo");
    await expect(button(popup, "Undo")).toBeFocused();
    await expect(empty(popup)).toBeVisible();
    await expect(rows(popup)).toHaveCount(0);

    await use(popup, button(popup, "Undo"));
    await expect(rows(popup)).toHaveText([/Alder/, /Birch/, /Elm/]);
    await expect(message(popup)).toHaveCount(0);
    await expect(search(popup)).toBeFocused();
  });
}

test("clearing a single tab says so in the singular", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await putClosed(popup, [{ url: "https://acme.example/1", title: "Alder", closedAt: 1 }]);
  await footer(popup).click();

  await button(popup, "Clear all").click();

  await expect(message(popup)).toHaveText("1 closed tab cleared.Undo");
});

test("an empty list says so, and Back and Escape leave it", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);

  await footer(popup).click();
  await expect(empty(popup)).toBeVisible();
  await expect(button(popup, "Clear all")).toHaveCount(0);
  await button(popup, "Back to tabs").click();
  await expect(footer(popup)).toBeVisible();
  await expect(search(popup)).toBeFocused();

  await press(popup, footer(popup));
  await popup.keyboard.press("Escape");
  await expect(footer(popup)).toBeVisible();
  await expect(search(popup)).toBeFocused();
});

test("while the list is being read only the heading shows", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await withClosed(popup);
  // A write that stays open holds back every later read.
  await popup.evaluate(async () => {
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

  await footer(popup).click();
  await expect(popup.getByRole("heading", { name: "Closed tabs" })).toBeVisible();
  await expect(empty(popup)).toHaveCount(0);
  await expect(button(popup, "Clear all")).toHaveCount(0);
  await expect(rows(popup)).toHaveCount(0);

  await popup.evaluate(() => (globalThis as unknown as { release: () => void }).release());
  await expect(rows(popup)).toHaveCount(3);
});

test("a tab that has gone is said to be gone, without Undo", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await withClosed(popup);
  await footer(popup).click();
  await expect(rows(popup)).toHaveCount(3);
  // Deleted without telling the popup, so its row stays.
  await popup.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("layby");
      request.onsuccess = () => resolve(request.result);
    });
    const saving = database.transaction("tabs", "readwrite");
    const tabs = saving.objectStore("tabs");
    tabs.getAll().onsuccess = function () {
      for (const tab of this.result as { key: string; title: string }[]) {
        if (tab.title === "Birch") tabs.delete(tab.key);
      }
    };
    await new Promise((resolve) => (saving.oncomplete = resolve));
    database.close();
  });

  await rows(popup).filter({ hasText: "Birch" }).click();

  await expect(message(popup)).toHaveText("That tab is no longer there.");
  await expect(button(popup, "Undo")).toHaveCount(0);
});

test("an address Chrome won't open stays in the list", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await putClosed(popup, [{ url: "javascript:void 0", title: "Script", closedAt: 1 }]);
  await footer(popup).click();

  await rows(popup).click();

  await expect(message(popup)).toHaveText("Chrome won’t open this address.");
  await expect(rows(popup)).toHaveText([/Script/]);
});

for (const [problem, said] of [
  ["dragging", "Chrome is busy while a tab is dragged. Try again."],
  ["not-saved", "That couldn’t be saved, so nothing changed."],
  ["failed", "That didn’t work. Try again."],
] as const) {
  test(`a ${problem} answer says what went wrong`, async ({ context, origin }) => {
    const { popup } = await openPopup(context, origin);
    await answerWith(popup, { ok: false, problem });

    await button(popup, "Pin").click();

    await expect(message(popup)).toHaveText(said);
  });
}

test("with no answer it says so, and pressing again works", async ({ context, origin }) => {
  const { popup, isPinned } = await openPopup(context, origin);
  await answerWith(popup, "nothing");

  await button(popup, "Pin").click();
  await expect(message(popup)).toHaveText("That didn’t work. Try again.");

  await popup.evaluate(() => {
    const { real } = globalThis as unknown as { real: typeof chrome.runtime.sendMessage };
    chrome.runtime.sendMessage = real;
  });
  await button(popup, "Pin").click();
  await expect(message(popup)).toHaveText("Pinned.Undo");
  expect(await isPinned()).toBe(true);
});

test("a second press while the first is waiting does nothing", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await answerWith(popup, "never");
  const asked = () => popup.evaluate(() => (globalThis as unknown as { asked: number }).asked);

  await button(popup, "Pin").click();
  await expect.poll(asked).toBe(1);
  await button(popup, "Pin").click();

  expect(await asked()).toBe(1);
});

test("an answer that never comes says so, and the next press is heard", async ({
  context,
  origin,
}) => {
  const { popup } = await openPopup(context, origin);
  await popup.clock.install();
  await answerWith(popup, "never");
  const asked = () => popup.evaluate(() => (globalThis as unknown as { asked: number }).asked);

  await button(popup, "Pin").click();
  await expect.poll(asked).toBe(1);
  await popup.clock.fastForward(10_000);
  await expect(message(popup)).toHaveText("That didn’t work. Try again.");

  await button(popup, "Pin").click();
  await expect.poll(asked).toBe(2);
});

test("a very long title leaves Undo and the list on screen", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await popup.setViewportSize({ width: 400, height: 560 });
  await putClosed(popup, [
    { url: "https://acme.example/long", title: "long".repeat(500), closedAt: 2 },
    { url: "https://acme.example/elm", title: "Elm", closedAt: 1 },
  ]);
  await footer(popup).click();

  await button(popup, `Remove ${"long".repeat(500)} from this list`).click();

  await expect(button(popup, "Undo")).toBeInViewport();
  await expect(rows(popup)).toBeInViewport();
});

test("an undo that fails can be pressed again", async ({ context, origin }) => {
  const { popup } = await openPopup(context, origin);
  await withClosed(popup);
  await footer(popup).click();
  await button(popup, "Clear all").click();
  await expect(message(popup)).toHaveText("3 closed tabs cleared.Undo");
  await answerWith(popup, { ok: false, problem: "not-saved" });

  await button(popup, "Undo").click();
  await expect(message(popup)).toHaveText("That couldn’t be saved, so nothing changed.Undo");

  await popup.evaluate(() => {
    const { real } = globalThis as unknown as { real: typeof chrome.runtime.sendMessage };
    chrome.runtime.sendMessage = real;
  });
  await button(popup, "Undo").click();
  await expect(footer(popup).or(rows(popup).first())).toBeVisible();
  await expect(message(popup)).toHaveCount(0);
});
