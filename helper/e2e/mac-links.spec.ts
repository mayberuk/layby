import { chromium, expect, test, type BrowserContext, type Worker } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromiumProgram, idFromKey, screen, throwawayBrowserFolder } from "./chromium";
import { servePages, type PageServer } from "./page-server";

declare const chrome: {
  storage: { local: { get(key: string): Promise<{ pages?: Committed[] }> } };
  tabs: { create(tab: { url: string }): Promise<unknown> };
};

type Committed = { url: string; transitionType: string; transitionQualifiers: string[] };

const probe = fileURLToPath(new URL("link-probe", import.meta.url));
const APP = chromiumProgram.slice(0, chromiumProgram.indexOf(".app/") + ".app".length);
const patient = { timeout: 30_000 };

test.skip(process.platform !== "darwin", "Only a Mac has `open -a`.");
test.slow();

let pages: PageServer;
let starts = 0;
test.beforeAll(async () => {
  pages = await servePages();
});
test.afterAll(async () => {
  await pages?.close();
});

/** Looks in the extension's storage files, as nothing is connected to the browser to ask. */
function onDisk(folder: string, address: string): boolean {
  const storage = join(folder, "Default", "Local Extension Settings", idFromKey(probe));
  if (!existsSync(storage)) return false;
  return readdirSync(storage).some((file) => {
    try {
      return readFileSync(join(storage, file)).includes(address);
    } catch {
      // The browser replaces these files while it runs.
      return false;
    }
  });
}

/** Starts the browser and waits until the probe is saving pages. */
async function start(folder: string): Promise<{ context: BrowserContext; worker: Worker }> {
  const context = await chromium.launchPersistentContext(folder, {
    executablePath: chromiumProgram,
    headless: false,
    ignoreDefaultArgs: ["--disable-extensions"],
    env: await screen(),
  });
  const page = await context.newPage();
  const ready = pages.address(`/ready-${++starts}`);
  // The background code can appear before it listens, so load the page until one is saved.
  const load = async () => {
    await page.goto(ready);
    return onDisk(folder, ready);
  };
  await expect.poll(load, patient).toBe(true);
  // Asked for only now: on a later start, a saved page is what starts the background code.
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  return { context, worker };
}

/** Prints and returns what the probe saved for an address, or nothing if it never did. */
async function label(worker: Worker, how: string, address: string) {
  let committed: Committed | undefined;
  const read = async () => {
    const saved = await worker.evaluate(() => chrome.storage.local.get("pages"));
    committed = saved.pages?.find(({ url }) => url === address);
    return committed;
  };
  // A page that was never saved still gets its line, and then fails the expectation.
  await expect
    .poll(read, patient)
    .toBeDefined()
    .catch(() => {});
  const got = committed
    ? `${committed.transitionType} [${committed.transitionQualifiers.join(", ")}]`
    : "nothing saved";
  console.log(`${how}: ${got}`);
  return committed;
}

function expectFromAnotherApp(committed: Committed | undefined) {
  expect(committed?.transitionType).toBe("start_page");
  expect(committed?.transitionQualifiers).not.toContain("forward_back");
}

function running(id: number): boolean {
  try {
    return process.kill(id, 0);
  } catch {
    return false;
  }
}

/** Quits a browser that Playwright didn't start. Its lock file is a link to "<computer>-<pid>". */
async function quit(folder: string): Promise<void> {
  let lock: string;
  try {
    lock = readlinkSync(join(folder, "SingletonLock"));
  } catch {
    return;
  }
  const id = Number(lock.slice(lock.lastIndexOf("-") + 1));
  if (!running(id)) return;
  process.kill(id, "SIGTERM");
  await expect.poll(() => running(id), patient).toBe(false);
}

test("a link from another app, with the browser open @smoke", async () => {
  const { context, worker } = await start(await throwawayBrowserFolder(probe, ["Default"]));
  try {
    const address = pages.address("/open");
    execFileSync("open", ["-a", APP, address]);
    expectFromAnotherApp(await label(worker, "another app, browser open", address));
  } finally {
    await context.close();
  }
});

test("a link from another app, with the browser closed", async () => {
  const folder = await throwawayBrowserFolder(probe, ["Default"]);
  const address = pages.address("/closed");
  // The extension misses a link that opens the browser unless it has already run and saved a page.
  await (await start(folder)).context.close();
  // The mock keychain is what Playwright starts it with. A real one may not read the signed settings.
  const args = [`--user-data-dir=${folder}`, "--no-first-run", "--use-mock-keychain"];
  execFileSync("open", ["-a", APP, address, "--args", ...args]);
  try {
    await expect
      .poll(() => onDisk(folder, address), patient)
      .toBe(true)
      .catch(() => {});
  } finally {
    await quit(folder);
  }
  const { context, worker } = await start(folder);
  try {
    expectFromAnotherApp(await label(worker, "another app, browser closed", address));
  } finally {
    await context.close();
  }
});

test("a clicked link and a tab an extension opens are labelled as links", async () => {
  const { context, worker } = await start(await throwawayBrowserFolder(probe, ["Default"]));
  try {
    const page = await context.newPage();
    await page.goto(pages.address("/start"));
    await page.getByRole("link").click();
    const clicked = await label(worker, "link in a page", pages.address("/clicked"));

    const address = pages.address("/extension");
    await worker.evaluate((url) => chrome.tabs.create({ url }), address);
    const opened = await label(worker, "tab opened by the extension", address);

    expect(clicked?.transitionType).toBe("link");
    expect(opened?.transitionType).toBe("link");
  } finally {
    await context.close();
  }
});
