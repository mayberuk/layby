import { chromium, type Page } from "@playwright/test";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, loaded, test as base } from "./extension.ts";

const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const [ACME, BIRCH] = ["https://acme.example/", "https://birch.example/"];
/** Asks "Leave site?" once something is typed in it. */
const FORM = "https://form.example/";
/** Plays a tone too quiet to hear, but not silence, which Chrome doesn't count as playing. */
const TONE = "https://tone.example/";
const BODIES: Record<string, string> = {
  [FORM]: "<input autofocus><script>onbeforeunload = (event) => event.preventDefault()</script>",
  [TONE]: `<button>Play</button><script>onclick = () => {
    const sound = new AudioContext();
    const tone = new OscillatorNode(sound);
    tone.connect(new GainNode(sound, { gain: 0.01 })).connect(sound.destination);
    tone.start();
  }</script>`,
};

/** Layby closes a page by itself only when it has access to look into it. No test can press Allow. */
const test = base.extend<{ withSound: boolean }>({
  withSound: [false, { option: true }],
  context: async ({ withSound }, use) => {
    const folder = await mkdtemp(join(tmpdir(), "layby-"));
    try {
      await cp(build, folder, { recursive: true });
      const file = join(folder, "manifest.json");
      const { optional_host_permissions: websites, ...manifest } = JSON.parse(
        await readFile(file, "utf8"),
      ) as Record<string, unknown>;
      await writeFile(file, JSON.stringify({ ...manifest, host_permissions: websites }));
      const context = await chromium.launchPersistentContext("", {
        channel: "chromium",
        // Playwright mutes Chromium, and then no tab is ever audible.
        ignoreDefaultArgs: withSound ? ["--mute-audio"] : [],
        args: [`--disable-extensions-except=${folder}`, `--load-extension=${folder}`],
      });
      await context.route("https://*.example/", (route) => {
        const body = BODIES[route.request().url()] ?? "";
        return route.fulfill({ contentType: "text/html", body: `<!doctype html>${body}` });
      });
      await use(context);
      await context.close();
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  },
});

type Row = {
  url: string;
  state: string;
  why?: { kind: string; ms?: number };
  waiting?: { why: string };
};

/** The saved records of the made-up pages. */
async function records(panel: Page): Promise<Row[]> {
  const rows = await panel.evaluate(async () => {
    // Opening a database that isn't there yet would create an empty one.
    if (!(await indexedDB.databases()).some(({ name }) => name === "layby")) return [];
    const answer = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.addEventListener("success", () => resolve(request.result));
        request.addEventListener("error", () => reject(request.error!));
      });
    const db = await answer(indexedDB.open("layby"));
    try {
      return (await answer(db.transaction("tabs").objectStore("tabs").getAll())) as Row[];
    } finally {
      db.close();
    }
  });
  return rows.filter(({ url }) => url.startsWith("https:"));
}

const listed = async (panel: Page) =>
  Object.fromEntries(
    (await records(panel)).map(({ url, state, why, waiting }) => [
      url,
      why ? [state, why] : waiting ? `waits: ${waiting.why}` : state,
    ]),
  );

/** Brings the panel to the front, and has Layby record that it is. */
async function returnTo(panel: Page): Promise<void> {
  await panel.bringToFront();
  await expect
    .poll(() => panel.evaluate(async () => (await chrome.tabs.getCurrent())?.active))
    .toBe(true);
  await panel.evaluate(() => chrome.runtime.sendMessage({ do: "look" }));
}

/** Opens these pages behind the panel, and waits until each has a record. */
async function openAll(panel: Page, urls: string[]): Promise<Page[]> {
  const pages: Page[] = [];
  for (const url of urls) {
    // A tab that Layby's own page opens starts loading before the made-up websites can answer it.
    const page = await panel.context().newPage();
    await page.goto(url);
    pages.push(page);
  }
  await loaded(panel);
  await returnTo(panel);
  await expect
    .poll(() => listed(panel))
    .toEqual(Object.fromEntries(urls.map((url) => [url, "open"])));
  return pages;
}

/** Makes Layby and every wait 30 days old, and these pages unused for the given time. */
async function backdate(panel: Page, urls: string[], unused: number): Promise<void> {
  await panel.evaluate(
    async ({ pages, unused, long }) => {
      const longAgo = Date.now() - long;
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
        for (const tab of reading.result as Row[]) {
          if (pages.includes(tab.url)) tabs.put({ ...tab, lastUsed: Date.now() - unused });
        }
      });
      await new Promise<void>((resolve, reject) => {
        saving.addEventListener("complete", () => resolve());
        saving.addEventListener("abort", () => reject(saving.error!));
      });
      db.close();
    },
    { pages: urls, unused, long: 30 * DAY },
  );
}

const fireTimer = (panel: Page) =>
  panel.evaluate(() => chrome.alarms.create("check", { when: Date.now() }));

/** Notes every tab that comes to the front from now on. */
const watchFront = (panel: Page) =>
  panel.evaluate(() => {
    const seen: number[] = [];
    Object.assign(globalThis, { seen });
    chrome.tabs.onActivated.addListener(({ tabId }) => void seen.push(tabId));
  });
const cameToFront = (panel: Page) =>
  panel.evaluate(() => (globalThis as unknown as { seen: number[] }).seen);

const unused = { kind: "unused", ms: 3 * DAY };

test(
  "a tab unused for its limit closes, and is listed with the reason",
  { tag: "@smoke" },
  async ({ panel }) => {
    await openAll(panel, [ACME, BIRCH]);
    await backdate(panel, [BIRCH], 4 * DAY);
    await fireTimer(panel);
    await expect.poll(() => listed(panel)).toEqual({ [ACME]: "open", [BIRCH]: ["closed", unused] });
    const open = await panel.evaluate(async () =>
      (await chrome.tabs.query({})).map(({ url }) => url),
    );
    expect(open).toContain(ACME);
    expect(open).not.toContain(BIRCH);
  },
);

test(
  "a closed duplicate can be undone from Closed tabs",
  { tag: "@smoke" },
  async ({ context, origin, panel }) => {
    const [older] = await openAll(panel, [ACME]);
    await backdate(panel, [ACME], 1.5 * HOUR);
    const newer = await context.newPage();
    await newer.goto(ACME);
    await expect.poll(() => older?.isClosed()).toBe(true);

    const popup = await context.newPage();
    await popup.goto(`${origin}/popup.html`);
    await popup.getByRole("button", { name: /^Closed tabs/ }).click();
    const duplicate = popup.getByRole("button", { name: /Same address as another tab.*Undo/ });
    await duplicate.click();
    // Chrome is asked, because a tab the extension opens loads before the made-up site can answer.
    await expect
      .poll(() => panel.evaluate(async (url) => (await chrome.tabs.query({ url })).length, ACME))
      .toBe(2);
    expect(newer.isClosed()).toBe(false);
  },
);

for (const { left, what, expected } of [
  { left: "half a thought", what: "still has typed text stays open", expected: "waits: text" },
  { left: "", what: "had typed text, now deleted, closes", expected: ["closed", unused] },
]) {
  test(`a page that ${what} without a question, and the same tab stays in front`, async ({
    context,
    panel,
  }) => {
    const [form] = (await openAll(panel, [FORM])) as [Page];
    // Real typing, because Chrome only lets a page ask once the person has touched it.
    await form.bringToFront();
    await form.locator("input").pressSequentially("half a thought");
    await form.locator("input").fill(left);
    const questions: string[] = [];
    form.on("dialog", (dialog) => {
      questions.push(dialog.type());
      void dialog.accept();
    });
    await returnTo(panel);

    await watchFront(panel);
    await backdate(panel, [FORM], 4 * DAY);
    await fireTimer(panel);
    await expect.poll(() => listed(panel)).toEqual({ [FORM]: expected });
    expect(questions).toEqual([]);
    expect(await cameToFront(panel)).toEqual([]);
    expect(context.pages().includes(form)).toBe(left !== "");
    if (left !== "") await expect(form.locator("input")).toHaveValue(left);
  });
}

test.describe("with sound", () => {
  test.use({ withSound: true });

  test("a tab that is playing stays open", async ({ panel }) => {
    const [tone] = (await openAll(panel, [TONE, BIRCH])) as [Page, Page];
    await tone.bringToFront();
    await tone.getByRole("button").click();
    await panel.bringToFront();
    await expect
      .poll(() =>
        panel.evaluate(async () =>
          (await chrome.tabs.query({ audible: true })).map(({ url }) => url),
        ),
      )
      .toEqual([TONE]);
    await panel.evaluate(() => chrome.runtime.sendMessage({ do: "look" }));

    await backdate(panel, [TONE, BIRCH], 4 * DAY);
    await fireTimer(panel);
    await expect.poll(() => listed(panel)).toEqual({ [TONE]: "open", [BIRCH]: ["closed", unused] });
  });
});
