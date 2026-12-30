import {
  type BrowserContext,
  chromium,
  expect,
  type Page,
  test as base,
  type Worker,
} from "@playwright/test";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  chromiumProgram,
  idFromKey,
  screen,
  throwawayBrowserFolder,
} from "../../helper/e2e/chromium.ts";
import { servePages } from "../../helper/e2e/page-server.ts";

const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));
const helper = fileURLToPath(new URL("../../helper/dist/layby-helper", import.meta.url));

const REPORT = "http://acme.example/report";

// Waits end with the test's own time limit, not a shorter one.
const wait = expect.configure({ timeout: 0 });

type Profiles = {
  /** The first profile's popup, in a tab behind the report. */
  popup: Page;
  /** The Rules page in the second profile, in front there. */
  second: Page;
  /** Removes the helper and stops it in both profiles. */
  removeHelper: () => void;
};

/** Opens one of Layby's pages in the profile whose background code this is. */
async function openPage(context: BrowserContext, worker: Worker, name: string): Promise<Page> {
  const known = new Set(context.pages());
  const address = `chrome-extension://${idFromKey(build)}/${name}`;
  const create = () =>
    worker
      .evaluate((url) => chrome.tabs.create({ url }), address)
      .then(() => true)
      // A profile that has only just started may not have its window yet.
      .catch(() => false);
  await wait.poll(create).toBe(true);
  const opened = () => context.pages().find((page) => !known.has(page) && page.url() === address);
  await wait.poll(opened).toBeDefined();
  return opened()!;
}

/** Whether each tab a profile has at the report's address is in front. */
const reports = (page: Page) =>
  page.evaluate(
    async (address) =>
      (await chrome.tabs.query({}))
        .filter((tab) => (tab.pendingUrl ?? tab.url) === address)
        .map((tab) => tab.active),
    REPORT,
  );

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

const test = base.extend<{ profiles: Profiles }>({
  profiles: async ({}, use) => {
    const pages = await servePages();
    const folder = await throwawayBrowserFolder(build, ["Default", "Profile 1"]);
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
        // The page server has no https.
        "--disable-features=HttpsUpgrades",
      ],
      env: environment,
    });
    let start: ChildProcess | undefined;

    try {
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
      const popup = await openPage(context, worker, "popup.html");
      const coming = context.waitForEvent("serviceworker", { timeout: 0 });
      // No sandbox, as Playwright starts the first one, where the system forbids Chromium's.
      const args = ["--no-sandbox", `--user-data-dir=${folder}`, "--profile-directory=Profile 1"];
      start = spawn(chromiumProgram, args, { stdio: "ignore", env: environment });
      const second = await openPage(context, await coming, "rules.html");

      await popup.evaluate((url) => chrome.tabs.create({ url }), REPORT);
      const current = popup.getByRole("region", { name: "Current tab" });
      await wait(current).toContainText("Acme report");
      await button(popup, "Move").press("Enter");

      await use({
        popup,
        second,
        removeHelper() {
          execFileSync(helper, ["uninstall", "--browser-folder", folder]);
          // Only the start script puts these words together, with this test's own folder.
          execFileSync("pkill", ["-f", `connect(-v2)? ${folder}`]);
        },
      });
    } finally {
      start?.kill();
      await context.close();
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
      await pages.close();
    }
  },
});

test.slow();

test(
  "a moved tab is open once, behind in the other profile, and Undo opens it here again",
  { tag: "@smoke" },
  async ({ profiles: { popup, second } }) => {
    const other = popup.locator("[data-row]");
    await wait(other).toHaveCount(1);
    const name = (await other.getAttribute("title"))!;
    // From the search box, as in the popup itself.
    await popup.getByRole("textbox").press("ArrowDown");
    await wait(other).toBeFocused();
    await other.press("Enter");

    await wait(popup.getByRole("status")).toContainText(`Moved to ${name}.`);
    await wait.poll(() => reports(popup)).toEqual([]);
    expect(await reports(second)).toEqual([false]);

    const undo = button(popup, "Undo");
    await wait(undo).toBeFocused();
    await undo.press("Enter");
    await wait.poll(() => reports(popup)).toHaveLength(1);
    expect(await reports(second)).toEqual([false]);
  },
);

test("with the helper gone, the tab stays here and the popup says what Move needs", async ({
  profiles: { popup, second, removeHelper },
}) => {
  await wait(popup.locator("[data-row]")).toHaveCount(1);
  const other = await popup.evaluate(async () => {
    type View = { profiles: { others: { id: string }[] } };
    return (await chrome.storage.session.get<View>("profiles")).profiles.others[0]!.id;
  });
  removeHelper();
  await wait(popup.getByText("Moving a tab needs Layby’s helper")).toBeVisible();
  await wait(popup.locator("[data-row]")).toHaveCount(0);

  // As a popup would ask that hadn't heard yet.
  const answer = await popup.evaluate(
    async ({ to, url }) => {
      const reading = indexedDB.open("layby");
      await new Promise((resolve) => reading.addEventListener("success", resolve));
      const all = reading.result.transaction("tabs").objectStore("tabs").getAll();
      await new Promise((resolve) => all.addEventListener("success", resolve));
      reading.result.close();
      const tabs = all.result as { key: string; url: string; state: string }[];
      const { key } = tabs.find((tab) => tab.url === url && tab.state === "open")!;
      return chrome.runtime.sendMessage<object, unknown>({ do: "move", key, to });
    },
    { to: other, url: REPORT },
  );
  expect(answer).toEqual({ ok: false, problem: "no-helper" });
  expect(await reports(popup)).toEqual([true]);
  expect(await reports(second)).toEqual([]);
});
