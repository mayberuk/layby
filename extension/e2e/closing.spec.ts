import { chromium, type Page } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { expect, loaded, test } from "./extension.ts";

const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

const page = (name: string, body = "") => `data:text/html,<title>${name}</title>${body}`;
const [ACME, BIRCH] = [page("Acme"), page("Birch")];
/** Asks "Leave site?" once something is typed in it. */
const FORM = page(
  "Form",
  "<input autofocus><script>onbeforeunload = (event) => event.preventDefault()</script>",
);
/** Plays a tone too quiet to hear, but not silence, which Chrome doesn't count as playing. */
const TONE = page(
  "Tone",
  `<button>Play</button><script>onclick = () => {
    const sound = new AudioContext();
    const tone = new OscillatorNode(sound);
    tone.connect(new GainNode(sound, { gain: 0.01 })).connect(sound.destination);
    tone.start();
  }</script>`.replaceAll(/\s+/g, " "),
);

type Row = { url: string; state: string; why?: { kind: string; ms?: number } };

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
  return rows.filter(({ url }) => url.startsWith("data:"));
}

const listed = async (panel: Page) =>
  Object.fromEntries(
    (await records(panel)).map(({ url, state, why }) => [url, why ? [state, why] : state]),
  );

/** Opens these pages behind the panel, and waits until each has a record. */
async function openAll(panel: Page, urls: string[]): Promise<void> {
  for (const url of urls) {
    await panel.evaluate((wanted) => chrome.tabs.create({ url: wanted, active: false }), url);
  }
  await loaded(panel);
  await expect
    .poll(() => listed(panel))
    .toEqual(Object.fromEntries(urls.map((url) => [url, "open"])));
}

/** Makes Layby and every wait 30 days old, and these pages unused for that many days. */
async function backdate(panel: Page, urls: string[], days: number): Promise<void> {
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
    { pages: urls, unused: days * DAY, long: 30 * DAY },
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
    await backdate(panel, [BIRCH], 4);
    await fireTimer(panel);
    await expect.poll(() => listed(panel)).toEqual({ [ACME]: "open", [BIRCH]: ["closed", unused] });
    const open = await panel.evaluate(async () =>
      (await chrome.tabs.query({})).map(({ url }) => url),
    );
    expect(open).toContain(ACME);
    expect(open).not.toContain(BIRCH);
  },
);

test("a page with typed text closes without a question, and the same tab stays in front", async ({
  context,
  panel,
}) => {
  await openAll(panel, [FORM]);
  const form = context.pages().find((each) => each.url().includes("Form"))!;
  // Real typing, because Chrome only lets a page ask once the person has touched it.
  await form.bringToFront();
  await form.locator("input").pressSequentially("half a thought");
  const questions: string[] = [];
  form.on("dialog", (dialog) => {
    questions.push(dialog.type());
    void dialog.accept();
  });
  await panel.bringToFront();
  await expect
    .poll(() => panel.evaluate(async () => (await chrome.tabs.getCurrent())?.active))
    .toBe(true);
  // Until this is recorded, the form is still the tab in front.
  await panel.evaluate(() => chrome.runtime.sendMessage({ do: "look" }));

  await watchFront(panel);
  await backdate(panel, [FORM], 4);
  await fireTimer(panel);
  await expect.poll(() => listed(panel)).toEqual({ [FORM]: ["closed", unused] });
  expect(questions).toEqual([]);
  expect(await cameToFront(panel)).toEqual([]);
});

const withSound = test.extend({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      // Playwright mutes Chromium, and then no tab is ever audible.
      ignoreDefaultArgs: ["--mute-audio"],
      args: [`--disable-extensions-except=${build}`, `--load-extension=${build}`],
    });
    await use(context);
    await context.close();
  },
});

withSound("a tab that is playing stays open", async ({ context, panel }) => {
  await openAll(panel, [TONE, BIRCH]);
  const tone = context.pages().find((each) => each.url().includes("Tone"))!;
  await tone.bringToFront();
  await tone.getByRole("button").click();
  await panel.bringToFront();
  await expect
    .poll(() =>
      panel.evaluate(async () =>
        (await chrome.tabs.query({ audible: true })).map(({ title }) => title),
      ),
    )
    .toEqual(["Tone"]);
  await panel.evaluate(() => chrome.runtime.sendMessage({ do: "look" }));

  await backdate(panel, [TONE, BIRCH], 4);
  await fireTimer(panel);
  await expect.poll(() => listed(panel)).toEqual({ [TONE]: "open", [BIRCH]: ["closed", unused] });
});
