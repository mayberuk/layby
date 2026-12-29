import {
  chromium,
  expect,
  test as base,
  type BrowserContext,
  type Page,
  type Worker,
} from "@playwright/test";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromiumProgram, screen, throwawayBrowserFolder } from "../../helper/e2e/chromium.ts";
import { servePages } from "../../helper/e2e/page-server.ts";

const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));
const helper = fileURLToPath(new URL("../../helper/dist/layby-helper", import.meta.url));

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

/** Waits end with the test's own time limit, not a shorter one. */
export const wait = expect.configure({ timeout: 0 });

export type TwoProfiles = {
  context: BrowserContext;
  /** The Rules page in each profile. */
  first: Page;
  second: Page;
  /** Closes every window of the second profile, and waits until Chrome has unloaded it. */
  closeSecond: () => Promise<void>;
  /** Waits for the second profile to start, and opens the Rules page in it. */
  secondStarts: (start: () => void) => Promise<Page>;
  /** Starts Chromium again with an address, as another app does. The first profile gets it. */
  openFromApp: (url: string) => void;
};

/** Opens one of Layby's pages in the profile that a page or background code belongs to. */
export async function openPage(
  context: BrowserContext,
  from: Worker | Page,
  name: string,
): Promise<Page> {
  const known = new Set(context.pages());
  const address = `chrome-extension://${await idFromKey(build)}/${name}`;
  const open = async (url: string) => {
    await chrome.tabs.create({ url });
  };
  const create = () =>
    ("goto" in from ? from.evaluate(open, address) : from.evaluate(open, address))
      .then(() => true)
      // A profile that has only just started may not have its window yet.
      .catch(() => false);
  await wait.poll(create).toBe(true);
  const opened = () => context.pages().find((page) => !known.has(page) && page.url() === address);
  await wait.poll(opened).toBeDefined();
  return opened()!;
}

export async function send(page: Page, message: object): Promise<void> {
  const answer = await page.evaluate(
    (asked) => chrome.runtime.sendMessage<object, unknown>(asked),
    message,
  );
  expect(answer).toMatchObject({ ok: true });
}

type Other = { id: string; name: string; here: boolean };

/** The other profile as this one's helper last listed it, once it is or isn't open. */
export async function otherProfile(page: Page, here: boolean): Promise<Other> {
  const others = () =>
    page.evaluate(async () => {
      type View = { profiles?: { others: Other[] } };
      return (await chrome.storage.session.get<View>("profiles")).profiles?.others ?? [];
    });
  await wait.poll(others).toEqual([expect.objectContaining({ here })]);
  return (await others())[0]!;
}

/** How many tabs a profile has at an address, loaded or not. */
export const copies = (page: Page, url: string) =>
  page.evaluate(
    async (address) =>
      (await chrome.tabs.query({})).filter((tab) => (tab.pendingUrl ?? tab.url) === address).length,
    url,
  );

export const hasLoaded = (page: Page, url: string) =>
  page.evaluate(
    async (address) =>
      (await chrome.tabs.query({ status: "complete" })).some((tab) => tab.url === address),
    url,
  );

/** Layby asks nothing just after Chrome starts, so this puts the start further back. */
export const notJustStarted = (page: Page) =>
  page.evaluate(() => chrome.storage.session.set({ startedAt: 0 }));

/** A build that may look into websites from the start, because no test can press Allow. */
async function copyWithAccess(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "layby-"));
  await cp(build, folder, { recursive: true });
  const file = join(folder, "manifest.json");
  const { optional_host_permissions: websites, ...manifest } = JSON.parse(
    await readFile(file, "utf8"),
  ) as Record<string, unknown>;
  await writeFile(file, JSON.stringify({ ...manifest, host_permissions: websites }));
  return folder;
}

/** Gives a throwaway folder's two profiles made-up names, before Chromium next starts. */
export async function nameProfiles(folder: string, names: [string, string]): Promise<void> {
  const read = async (path: string) =>
    JSON.parse(await readFile(path, "utf8")) as Record<string, any>;
  const state = await read(join(folder, "Local State"));
  for (const [at, profile] of ["Default", "Profile 1"].entries()) {
    const entry = state.profile.info_cache[profile];
    Object.assign(entry, { name: names[at], is_using_default_name: false });
    const path = join(folder, profile, "Preferences");
    const preferences = await read(path);
    preferences.profile = { ...preferences.profile, name: names[at] };
    await writeFile(path, JSON.stringify(preferences));
  }
  await writeFile(join(folder, "Local State"), JSON.stringify(state));
}

/** Runs two profiles of one browser, joined by the real helper. */
export async function withTwoProfiles(
  { hasAccess }: { hasAccess: boolean },
  use: (profiles: TwoProfiles) => Promise<void>,
): Promise<void> {
  const extension = hasAccess ? await copyWithAccess() : build;
  const pages = await servePages();
  const folder = await throwawayBrowserFolder(extension, ["Default", "Profile 1"]);
  await nameProfiles(folder, ["Home", "Acme"]);
  execFileSync(helper, ["install", "--browser-folder", folder]);
  const environment = await screen();
  const context = await chromium.launchPersistentContext(folder, {
    executablePath: chromiumProgram,
    headless: false,
    ignoreDefaultArgs: ["--disable-extensions"],
    args: [
      // Without this, the profile installed last is the one that opens.
      "--profile-directory=Default",
      // The made-up site is the local page server, and no other address leaves the computer.
      `--host-resolver-rules=MAP *.example ${new URL(pages.address("/")).host},MAP * ~NOTFOUND`,
      // Playwright's own list keeps a profile loaded after its last window closes. The last of
      // each switch wins. The page server has no https.
      "--disable-features=HttpsUpgrades",
      "--enable-features=DestroyProfileOnBrowserClose",
    ],
    env: environment,
  });
  const starts: ChildProcess[] = [];
  function startAgain(profile: string, ...rest: string[]): void {
    // No sandbox, as Playwright starts the first one, where the system forbids Chromium's.
    const args = ["--no-sandbox", `--user-data-dir=${folder}`, `--profile-directory=${profile}`];
    starts.push(spawn(chromiumProgram, [...args, ...rest], { stdio: "ignore", env: environment }));
  }
  async function secondStarts(start: () => void): Promise<Page> {
    const coming = context.waitForEvent("serviceworker", { timeout: 0 });
    start();
    return openPage(context, await coming, "rules.html");
  }

  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    const first = await openPage(context, worker, "rules.html");
    const second = await secondStarts(() => startAgain("Profile 1"));
    await otherProfile(first, true);
    await use({
      context,
      first,
      second,
      secondStarts,
      openFromApp: (url) => startAgain("Default", url),
      async closeSecond() {
        await second
          .evaluate(async () => {
            for (const { id } of await chrome.windows.getAll()) await chrome.windows.remove(id!);
          })
          .catch((error: Error) => {
            // The page goes with its window, perhaps before it replies.
            if (!error.message.includes("closed")) throw error;
          });
        // Its background code goes only when Chrome has unloaded the profile.
        await wait.poll(() => context.serviceWorkers().length).toBe(1);
        await otherProfile(first, false);
      },
    });
  } finally {
    for (const start of starts) start.kill();
    await context.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    if (hasAccess) await rm(extension, { recursive: true, force: true, maxRetries: 5 });
    await pages.close();
  }
}

export { expect };
