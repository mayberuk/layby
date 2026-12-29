import {
  chromium,
  expect,
  test as base,
  type BrowserContext,
  type Page,
  type Worker,
} from "@playwright/test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));

/** A properly installed copy, which can be quit and started again in the same profile. */
export type Installed = {
  panel(): Promise<Page>;
  origin: string;
  context(): BrowserContext;
  quit(how: "normal" | "kill"): Promise<void>;
  start(how: { restore: boolean }): Promise<void>;
};

async function openPanel(context: BrowserContext, origin: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${origin}/rules.html`);
  return page;
}

/** The state of each saved record of the first-run page. */
async function welcomeRecords(worker: Worker): Promise<string[]> {
  return worker.evaluate(async () => {
    // Opening a database Layby hasn't made yet would make an empty one in its place.
    if (!(await indexedDB.databases()).some(({ name }) => name === "layby")) return [];
    const done = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const db = await done(indexedDB.open("layby"));
    const all = db.transaction("tabs").objectStore("tabs").getAll();
    const rows = (await done(all)) as { url: string; state: string }[];
    db.close();
    return rows.filter(({ url }) => url.endsWith("/welcome.html")).map(({ state }) => state);
  });
}

export const welcomePage = (context: BrowserContext): Page | undefined =>
  context.pages().find((page) => page.url().endsWith("/welcome.html"));

/** Installing opens the first-run page. Closes it, and waits until Layby has seen it go. */
async function closeWelcome(context: BrowserContext): Promise<void> {
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  await expect.poll(() => welcomePage(context)).toBeDefined();
  // Closed before it's recorded, Layby could record it afterwards from an older look at the tabs.
  await expect.poll(() => welcomeRecords(worker)).toEqual(["open"]);
  await welcomePage(context)!.close();
  await expect.poll(() => welcomeRecords(worker)).toEqual([]);
}

async function browserSession(context: BrowserContext) {
  const browser = context.browser();
  if (!browser) throw new Error("This Chromium has no debugging connection.");
  return browser.newBrowserCDPSession();
}

/** Chrome works out the id from the manifest's public key. */
export async function idFromKey(folder: string): Promise<string> {
  const { key } = JSON.parse(await readFile(join(folder, "manifest.json"), "utf8")) as {
    key: string;
  };
  const digits = createHash("sha256").update(Buffer.from(key, "base64")).digest("hex").slice(0, 32);
  return digits.replace(/./g, (digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)));
}

/** Writes what "Load unpacked" would. With `--load-extension`, Layby would start too late. */
async function installInto(profile: string, id: string): Promise<void> {
  const unpacked = { path: build, location: 4, creation_flags: 38 };
  const settings = { [id]: { ...unpacked, from_webstore: false, disable_reasons: [] } };
  const preferences = { extensions: { ui: { developer_mode: true }, settings } };
  await mkdir(join(profile, "Default"));
  await writeFile(join(profile, "Default", "Preferences"), JSON.stringify(preferences));
}

async function kill(context: BrowserContext): Promise<void> {
  const session = await browserSession(context);
  const { processInfo } = await session.send("SystemInfo.getProcessInfo");
  const browser = processInfo.find(({ type }) => type === "browser");
  if (!browser) throw new Error("Chromium didn't say which process it is.");
  const closed = new Promise((resolve) => context.once("close", resolve));
  process.kill(browser.id, "SIGKILL");
  await closed;
}

export const test = base.extend<{
  /** Leaves the first-run page open. */
  firstRun: boolean;
  context: BrowserContext;
  origin: string;
  panel: Page;
  installed: Installed;
}>({
  firstRun: [false, { option: true }],
  context: async ({ firstRun }, use) => {
    const context = await chromium.launchPersistentContext("", {
      channel: "chromium",
      args: [`--disable-extensions-except=${build}`, `--load-extension=${build}`],
    });
    if (!firstRun) await closeWelcome(context);
    await use(context);
    await context.close();
  },
  origin: async ({ context }, use) => {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    await use(`chrome-extension://${new URL(worker.url()).host}`);
  },
  panel: async ({ context, origin }, use) => {
    await use(await openPanel(context, origin));
  },
  installed: async ({}, use) => {
    const profile = await mkdtemp(join(tmpdir(), "layby-"));
    const id = await idFromKey(build);
    const origin = `chrome-extension://${id}`;
    await installInto(profile, id);

    let running: BrowserContext | null = null;
    const context = () => {
      if (!running) throw new Error("Chromium isn't running. Call start first.");
      return running;
    };
    const start = async ({ restore }: { restore: boolean }) => {
      if (running) throw new Error("Chromium is already running. Call quit first.");
      running = await chromium.launchPersistentContext(profile, {
        channel: "chromium",
        ignoreDefaultArgs: ["--disable-extensions"],
        args: restore ? ["--restore-last-session"] : [],
      });
    };
    const quit = async (how: "normal" | "kill") => {
      await (how === "kill" ? kill(context()) : context().close());
      running = null;
    };

    try {
      await start({ restore: false });
      await use({ panel: () => openPanel(context(), origin), origin, context, quit, start });
    } finally {
      if (running) await quit("normal");
      await rm(profile, { recursive: true, force: true, maxRetries: 5 });
    }
  },
});

/**
 * Waits until every tab has loaded. Before that it can lack its address, and Chrome can fail to
 * bring it back after a quit.
 */
export async function loaded(panel: Page): Promise<void> {
  const loading = () =>
    panel.evaluate(async () =>
      (await chrome.tabs.query({})).filter((tab) => !tab.url || tab.status !== "complete"),
    );
  await expect.poll(loading).toEqual([]);
}

/** Stops the background code, as Chrome does when it's idle. The next event starts it again. */
export async function stopBackground(panel: Page): Promise<void> {
  const session = await browserSession(panel.context());
  const home = `chrome-extension://${new URL(panel.url()).host}/`;
  const running = async () => {
    const { targetInfos } = await session.send("Target.getTargets");
    return targetInfos.filter(({ type, url }) => type === "service_worker" && url.startsWith(home));
  };
  const closed = (await running()).map(({ targetId }) => targetId);
  // Playwright doesn't pass on Target.targetDestroyed, so ask until they're gone. An event may
  // have started the code again by then, as a new target.
  // Chrome can ignore a close that reaches a worker that is busy, so each look asks again.
  const left = async () => {
    const still = (await running()).filter(({ targetId }) => closed.includes(targetId));
    for (const { targetId } of still) {
      // It may have gone since the look.
      await session.send("Target.closeTarget", { targetId }).catch(() => {});
    }
    return still;
  };
  await expect.poll(left, { intervals: [10, 100, 250] }).toEqual([]);
  await session.detach();
}

export { expect };
