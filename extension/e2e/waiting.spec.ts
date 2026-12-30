import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, loaded, test as base } from "./extension.ts";

const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));
const DAY = 24 * 60 * 60_000;
const DRAFT = "7";

/**
 * An editor that takes input through a hidden text box and shows the text in a div, so the box is
 * always empty. `wrap` is the style of what holds the box.
 */
const hiddenBox = (boxStyle: string, { wrap = "", type = "" } = {}) => `
  <div id=editor class="${type}" style="position: relative; height: 40px">
    <div style="${wrap}"><textarea style="position: absolute; ${boxStyle}"></textarea></div>
    <div id=shown style="height: 40px"></div>
  </div>
  <script>
    const box = editor.querySelector("textarea");
    editor.onclick = () => box.focus();
    box.oninput = () => { shown.textContent += box.value; box.value = ""; };
  </script>`;

type PageKind = { body: string; frame?: boolean; box?: string; shown?: string };

/** Pages by the name in their address. `box` is where the typing goes, in the page or its frame. */
const PAGES: Record<string, PageKind> = {
  empty: { body: "<textarea></textarea><input><div contenteditable></div>" },
  "text box": { body: "<textarea id=box></textarea>", box: "#box" },
  editor: { body: "<div id=box contenteditable><p><br></p></div>", box: "#box" },
  frame: {
    body: '<iframe src="https://birch.example/?text%20box"></iframe>',
    frame: true,
    box: "#box",
  },
  "1 px box editor": {
    body: hiddenBox("width: 1px; height: 20px; padding: 0; border: 0"),
    box: "#editor",
    shown: "#shown",
  },
  "see-through box editor": {
    body: hiddenBox("opacity: 0; width: 200px; height: 30px"),
    box: "#editor",
    shown: "#shown",
  },
  // CodeMirror 5 clips a full-sized box instead of shrinking it, so only its class gives it away.
  "CodeMirror 5 editor": {
    body: hiddenBox("width: 1000px; height: 1em", {
      wrap: "overflow: hidden; position: relative; width: 3px; height: 0",
      type: "CodeMirror",
    }),
    box: "#editor",
    shown: "#shown",
  },
  "EditContext editor": {
    body: `<div id=editor tabindex=0 style="height: 40px"></div><script>
      editor.editContext = new EditContext();
      editor.editContext.ontextupdate = ({ text }) => { editor.textContent += text; };
    </script>`,
    box: "#editor",
    shown: "#editor",
  },
  ...Object.fromEntries(
    ["text", "search", "email", "tel", "url", "password", "number"].map((type) => [
      `${type} input`,
      { body: `<input id=box type=${type}>`, box: "#box" },
    ]),
  ),
  "plain editor": { body: "<div id=box contenteditable=plaintext-only></div>", box: "#box" },
  "page as editor": {
    body: "<body id=box><script>document.designMode = 'on'</script>",
    box: "#box",
  },
  "open shadow root": {
    body: `<div id=host style="display: inline-block"></div><script>
      host.attachShadow({ mode: "open" }).innerHTML = "<textarea></textarea>";
    </script>`,
    box: "#host",
  },
  "closed shadow root": {
    body: `<div id=host style="display: inline-block"></div><script>
      host.attachShadow({ mode: "closed" }).innerHTML = "<textarea></textarea>";
    </script>`,
    box: "#host",
  },
};
const addressOf = (name: string) => `https://acme.example/?${encodeURIComponent(name)}`;

/** Runs the build with the websites it may look into already allowed, because no test can press Allow. */
async function copyWithAccess(folder: string): Promise<void> {
  await cp(build, folder, { recursive: true });
  const file = join(folder, "manifest.json");
  const { optional_host_permissions: websites, ...manifest } = JSON.parse(
    await readFile(file, "utf8"),
  ) as Record<string, unknown>;
  await writeFile(file, JSON.stringify({ ...manifest, host_permissions: websites }));
}

const test = base.extend<{ hasAccess: boolean }>({
  hasAccess: [true, { option: true }],
  context: async ({ hasAccess }, use) => {
    const folder = await mkdtemp(join(tmpdir(), "layby-"));
    try {
      await (hasAccess ? copyWithAccess(folder) : cp(build, folder, { recursive: true }));
      const context = await chromium.launchPersistentContext("", {
        channel: "chromium",
        args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`],
      });
      await context.route("https://*.example/**", (route) => {
        const name = decodeURIComponent(new URL(route.request().url()).search.slice(1));
        const body = `<!doctype html><title>${name}</title>${PAGES[name]?.body ?? ""}`;
        return route.fulfill({ contentType: "text/html", body });
      });
      await use(context);
      await context.close();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  },
});

/** Opens a page and types in its box, which is empty until then. */
async function openAndType(context: BrowserContext, name: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(addressOf(name));
  const { box, frame } = PAGES[name]!;
  if (box === undefined) return page;
  const place = frame ? page.frameLocator("iframe").locator(box) : page.locator(box);
  await place.click();
  await page.keyboard.type(DRAFT);
  return page;
}

/** Makes Layby 30 days old and these pages unused for 4 days, a day past their limit. */
async function backdate(panel: Page, urls: string[]): Promise<void> {
  await panel.evaluate(
    async ({ pages, day }) => {
      const longAgo = Date.now() - 30 * day;
      const { settings } = await chrome.storage.local.get<{ settings: object }>("settings");
      const watch = { awakeSince: longAgo, editedAt: longAgo, dueAt: null };
      await chrome.storage.local.set({ settings: { ...settings, installedAt: longAgo }, watch });

      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("layby");
        request.addEventListener("success", () => resolve(request.result));
        request.addEventListener("error", () => reject(request.error!));
      });
      const saving = db.transaction("tabs", "readwrite");
      const tabs = saving.objectStore("tabs");
      const reading = tabs.getAll();
      reading.addEventListener("success", () => {
        for (const tab of reading.result as { url: string }[]) {
          if (pages.includes(tab.url)) tabs.put({ ...tab, lastUsed: Date.now() - 4 * day });
        }
      });
      await new Promise<void>((resolve, reject) => {
        saving.addEventListener("complete", () => resolve());
        saving.addEventListener("abort", () => reject(saving.error!));
      });
      db.close();
    },
    { pages: urls, day: DAY },
  );
}

const look = (panel: Page) => panel.evaluate(() => chrome.runtime.sendMessage({ do: "look" }));

const openNames = (panel: Page) =>
  panel.evaluate(async () =>
    (await chrome.tabs.query({ url: "https://acme.example/*" }))
      // A tab Undo is still reopening has only the address it was asked for.
      .map(({ url, pendingUrl }) => decodeURIComponent(new URL(url || pendingUrl!).search.slice(1)))
      .sort((a, b) => a.localeCompare(b)),
  );

const badge = (panel: Page) => panel.evaluate(() => chrome.action.getBadgeText({}));

type TabEvent = { did: "unloaded" | "closed"; id: number; url?: string };

/** Records every tab this page sees unloaded or closed from now on. */
const watchTabs = (panel: Page) =>
  panel.evaluate(() => {
    const events: TabEvent[] = [];
    Object.assign(window, { events });
    chrome.tabs.onUpdated.addListener((id, change, tab) => {
      if (change.discarded) events.push({ did: "unloaded", id, url: tab.url });
    });
    chrome.tabs.onRemoved.addListener((id) => events.push({ did: "closed", id }));
  });

const tabEvents = (panel: Page) =>
  panel.evaluate(() => (window as unknown as { events: TabEvent[] }).events);

const waiting = (popup: Page) => popup.getByRole("region", { name: "Ready to close" });
const rowsOf = (popup: Page) =>
  waiting(popup)
    .locator("[data-row]")
    .evaluateAll((rows) =>
      rows
        .map((row) => [row.getAttribute("title"), row.lastElementChild?.textContent])
        .sort(([a], [b]) => a!.localeCompare(b!)),
    );
const button = (popup: Page, name: string) => popup.getByRole("button", { name, exact: true });

/** Opens these pages with something typed in each, lets their limit pass, and opens the popup. */
async function letLimitPass(context: BrowserContext, origin: string, names: string[]) {
  const pages = new Map<string, Page>();
  for (const name of names) pages.set(name, await openAndType(context, name));
  const popup = await context.newPage();
  await popup.goto(`${origin}/popup.html`);
  await popup.bringToFront();
  await loaded(popup);
  await expect
    .poll(() => popup.evaluate(async () => (await chrome.tabs.getCurrent())?.active))
    .toBe(true);
  // Until this is recorded, the last page is still the tab in front.
  await look(popup);
  await watchTabs(popup);
  await backdate(popup, names.map(addressOf));
  await popup.evaluate(() => chrome.alarms.create("check", { when: Date.now() }));
  return { popup, pages };
}

const DRAFTS = [
  "text box",
  "editor",
  "1 px box editor",
  "see-through box editor",
  "CodeMirror 5 editor",
  "EditContext editor",
  "frame",
];

test(
  "a page with typed text stays open and asks once for all, and only the empty page closes",
  { tag: "@smoke" },
  async ({ context, origin }) => {
    const { popup, pages } = await letLimitPass(context, origin, ["empty", ...DRAFTS]);

    const kept = DRAFTS.toSorted((a, b) => a.localeCompare(b));
    await expect.poll(() => openNames(popup)).toEqual(kept);
    await expect(popup.getByRole("heading", { name: "Ready to close 7" })).toBeVisible();
    await expect.poll(() => rowsOf(popup)).toEqual(kept.map((name) => [name, "Typed text"]));
    // Unloaded first, so that it can't ask "Leave site?", and nothing else was touched.
    await expect
      .poll(async () => (await tabEvents(popup)).map(({ did }) => did))
      .toEqual(["unloaded", "closed"]);
    const [unloaded, closed] = await tabEvents(popup);
    expect(unloaded!.url).toBe(addressOf("empty"));
    expect(closed!.id).toBe(unloaded!.id);
    await expect(button(popup, "Close all")).toHaveCount(1);
    await expect(waiting(popup).getByText("Closing loses typed text")).toBeVisible();
    await expect(button(popup, "Keep all")).toHaveCount(1);
    await expect(button(popup, "Check for typed text")).toHaveCount(0);
    await expect.poll(() => badge(popup)).toBe("7");
    await expect(pages.get("text box")!.locator("#box")).toHaveValue(DRAFT);
    await expect(pages.get("editor")!.locator("#box")).toContainText(DRAFT);
    const inFrame = pages.get("frame")!.frameLocator("iframe").locator("#box");
    await expect(inFrame).toHaveValue(DRAFT);
    for (const name of DRAFTS) {
      const { shown } = PAGES[name]!;
      if (shown === undefined) continue;
      const page = pages.get(name)!;
      await expect(page.locator(shown)).toHaveText(DRAFT);
      // Empty boxes, so it's the editor that was recognised and not text left in a box.
      for (const box of await page.locator("textarea").all()) await expect(box).toHaveValue("");
    }

    await waiting(popup).getByRole("button", { name: "editor Typed text", exact: true }).click();
    await expect
      .poll(() => popup.evaluate(async () => (await chrome.tabs.query({ active: true }))[0]?.title))
      .toBe("editor");
    await expect.poll(() => badge(popup)).toBe("6");
  },
);

test("typing in any kind of empty text field keeps its page open", async ({ context, origin }) => {
  const kinds = Object.keys(PAGES).filter((name) => name !== "empty" && !DRAFTS.includes(name));
  const { popup } = await letLimitPass(context, origin, ["empty", ...kinds]);

  const sorted = kinds.toSorted((a, b) => a.localeCompare(b));
  await expect.poll(() => rowsOf(popup)).toEqual(sorted.map((name) => [name, "Typed text"]));
  await expect.poll(() => openNames(popup)).toEqual(sorted);
});

test("a number box with text it can't read keeps its page open", async ({ context, origin }) => {
  const page = await context.newPage();
  await page.goto(addressOf("number input"));
  await page.locator("#box").click();
  await page.keyboard.type("1e");
  await expect(page.locator("#box")).toHaveValue("");

  const { popup } = await letLimitPass(context, origin, ["empty"]);
  await expect.poll(() => openNames(popup)).toEqual(["number input"]);
  await backdate(popup, [addressOf("number input")]);
  await popup.evaluate(() => chrome.alarms.create("check", { when: Date.now() }));
  await expect.poll(() => rowsOf(popup)).toEqual([["number input", "Typed text"]]);
});

test("a page Chrome has unloaded waits, and the popup says why", async ({ context, origin }) => {
  const page = await context.newPage();
  await page.goto(addressOf("text box"));
  const { popup } = await letLimitPass(context, origin, ["empty"]);
  await expect.poll(() => openNames(popup)).toEqual(["text box"]);
  await popup.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url: "https://acme.example/*" });
    if (tab?.url !== url) throw new Error("The text box page isn't open.");
    await chrome.tabs.discard(tab.id!);
  }, addressOf("text box"));
  await look(popup);
  await backdate(popup, [addressOf("text box")]);
  await popup.evaluate(() => chrome.alarms.create("check", { when: Date.now() }));

  await expect.poll(() => rowsOf(popup)).toEqual([["text box", "Can’t check"]]);
  await expect(waiting(popup).getByText("Closing loses typed text")).toBeVisible();
  await expect(
    waiting(popup).getByText("Can’t check: Layby couldn’t look into the page"),
  ).toBeVisible();
});

test.describe("without website access", () => {
  test.use({ hasAccess: false });

  const both = ["empty", "text box"];

  test("nothing closes until the person answers, and Close all can be undone", async ({
    context,
    origin,
  }) => {
    const { popup } = await letLimitPass(context, origin, both);
    await expect.poll(() => rowsOf(popup)).toEqual(both.map((name) => [name, "Can’t check"]));
    await expect.poll(() => openNames(popup)).toEqual(both);
    await expect.poll(() => badge(popup)).toBe("2");
    await expect(waiting(popup).getByText("Closing loses typed text")).toBeVisible();
    await expect(
      waiting(popup).getByText(
        "Can’t check without website access, so these tabs won’t close by themselves",
      ),
    ).toBeVisible();

    await button(popup, "Close all").press("Enter");
    await expect(waiting(popup)).toHaveCount(0);
    await expect.poll(() => openNames(popup)).toEqual([]);
    await expect(button(popup, "Undo")).toBeFocused();
    await expect.poll(() => badge(popup)).toBe("");
    await popup.keyboard.press("Enter");
    await expect.poll(() => openNames(popup)).toEqual(both);
    await expect(waiting(popup)).toHaveCount(0);
  });

  test("Keep all closes nothing, and a later check asks nothing", async ({ context, origin }) => {
    const { popup } = await letLimitPass(context, origin, both);
    await expect.poll(() => rowsOf(popup)).toEqual(both.map((name) => [name, "Can’t check"]));

    await button(popup, "Keep all").press("Enter");
    await expect(waiting(popup)).toHaveCount(0);
    await expect(
      popup.getByRole("textbox", { name: "Find any tab, open or closed" }),
    ).toBeFocused();
    await popup.evaluate(() => chrome.alarms.create("check", { when: Date.now() }));
    await look(popup);
    await expect.poll(() => openNames(popup)).toEqual(both);
    await expect(waiting(popup)).toHaveCount(0);
    await expect.poll(() => badge(popup)).toBe("");
  });

  test("the popup explains website access before Continue asks Chrome during the click", async ({
    context,
    origin,
  }) => {
    // Stands in for Chrome's own question, in the popup and before its code runs.
    await context.addInitScript(() => {
      if (!location.pathname.endsWith("popup.html")) return;
      const asked: unknown[] = [];
      const listeners = new Set<() => void>();
      let isGranted = false;
      Object.assign(window, { asked });
      Object.assign(chrome.permissions, {
        contains: () => Promise.resolve(isGranted),
        request(wanted: unknown) {
          asked.push([wanted, navigator.userActivation.isActive]);
          isGranted = asked.length > 1;
          if (isGranted) for (const listener of listeners) listener();
          return Promise.resolve(isGranted);
        },
      });
      Object.assign(chrome.permissions.onAdded, {
        addListener: (listener: () => void) => listeners.add(listener),
      });
    });
    const { popup } = await letLimitPass(context, origin, ["text box"]);
    const check = button(popup, "Check for typed text");
    const explanation = waiting(popup).getByRole("group", {
      name: "Chrome will ask to “Read and change all your data on all websites”",
    });
    const proceed = explanation.getByRole("button", { name: "Continue", exact: true });
    const asked = () => popup.evaluate(() => (window as unknown as { asked: unknown[] }).asked);
    const websites = { origins: ["http://*/*", "https://*/*"] };

    await check.click();
    await expect(explanation).toBeVisible();
    expect(await asked()).toEqual([]);
    await expect(explanation).toContainText("It’s optional.");
    await explanation.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(explanation).toHaveCount(0);
    expect(await asked()).toEqual([]);

    await check.click();
    await proceed.click();
    expect(await asked()).toEqual([[websites, true]]);
    await expect(check).toBeVisible();
    await check.click();
    await proceed.click();
    await expect(explanation).toHaveCount(0);
    await expect(check).toHaveCount(0);
    expect(await asked()).toEqual([
      [websites, true],
      [websites, true],
    ]);
    await expect.poll(() => openNames(popup)).toEqual(["text box"]);
  });
});
