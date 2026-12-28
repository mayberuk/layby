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
const INVOICES = "http://acme.example/invoices";
const LATE = "http://acme.example/late";

// Waits end with the test's own time limit, not a shorter one.
const wait = expect.configure({ timeout: 0 });

type Profiles = {
  /** The Rules page in each profile. */
  first: Page;
  second: Page;
  /** The second profile's id, as a rule names it. */
  secondId: string;
  /** Closes every window of the second profile, and waits until Chrome has unloaded it. */
  closeSecond: () => Promise<void>;
  /** Waits for the second profile to start, and opens the Rules page in it. */
  secondStarts: (start: () => void) => Promise<Page>;
  /** Starts Chromium again with an address, as another app does. The first profile gets it. */
  openFromApp: (url: string) => void;
};

/** Opens the Rules page in the profile whose background code this is. */
async function openRules(context: BrowserContext, worker: Worker): Promise<Page> {
  const known = new Set(context.pages());
  const address = `chrome-extension://${idFromKey(build)}/rules.html`;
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

async function send(page: Page, message: object): Promise<void> {
  const answer = await page.evaluate(
    (asked) => chrome.runtime.sendMessage<object, unknown>(asked),
    message,
  );
  expect(answer).toMatchObject({ ok: true });
}

/** Saves a rule for links. One with a new id goes above the others. */
const saveLinkRule = (page: Page, id: string, look: string, value: string, profile: string) =>
  send(page, {
    do: "edit",
    edit: {
      type: "save-rule",
      rule: { id, when: "link", any: false, conditions: [{ look, value }], then: { profile } },
    },
  });

type View = { profiles?: { others: { id: string; here: boolean }[] } };

/** The other profile as this one's helper last listed it, once it is or isn't open. */
async function otherProfile(page: Page, here: boolean): Promise<string> {
  const others = () =>
    page.evaluate(
      async () => (await chrome.storage.session.get<View>("profiles")).profiles?.others ?? [],
    );
  await wait.poll(others).toEqual([expect.objectContaining({ here })]);
  return (await others())[0]!.id;
}

/** How many tabs a profile has at an address, loaded or not. */
const copies = (page: Page, url: string) =>
  page.evaluate(
    async (address) =>
      (await chrome.tabs.query({})).filter((tab) => (tab.pendingUrl ?? tab.url) === address).length,
    url,
  );

const hasLoaded = (page: Page, url: string) =>
  page.evaluate(
    async (address) =>
      (await chrome.tabs.query({ status: "complete" })).some((tab) => tab.url === address),
    url,
  );

/** Links are on in the first profile, and a rule opens those to acme.example in the second. */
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
      starts.push(
        spawn(chromiumProgram, [...args, ...rest], { stdio: "ignore", env: environment }),
      );
    }
    async function secondStarts(start: () => void): Promise<Page> {
      const coming = context.waitForEvent("serviceworker", { timeout: 0 });
      start();
      return openRules(context, await coming);
    }

    try {
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
      const first = await openRules(context, worker);
      const second = await secondStarts(() => startAgain("Profile 1"));
      const secondId = await otherProfile(first, true);
      await saveLinkRule(first, "acme", "site", "acme.example", secondId);
      await first.getByRole("button", { name: "Turn on" }).press("Enter");
      await wait(first.getByRole("button", { name: "Turn off" })).toBeVisible();

      await use({
        first,
        second,
        secondId,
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
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
      await pages.close();
    }
  },
});

test.slow();

test(
  "a link from another app opens once in the profile its rule names, and closes here",
  { tag: "@smoke" },
  async ({ profiles: { first, second, openFromApp } }) => {
    openFromApp(REPORT);

    await wait.poll(() => copies(second, REPORT)).toBe(1);
    await wait.poll(() => copies(first, REPORT)).toBe(0);
    expect(await copies(second, REPORT)).toBe(1);
  },
);

test("a link opens in the profile its rule names when that one has no window", async ({
  profiles: { first, closeSecond, secondStarts, openFromApp },
}) => {
  await closeSecond();

  const second = await secondStarts(() => openFromApp(REPORT));

  await wait.poll(() => copies(first, REPORT)).toBe(0);
  expect(await copies(second, REPORT)).toBe(1);
});

test("a link waits for its page's title when a title rule is above one that matches at once", async ({
  profiles: { first, second, secondId, openFromApp },
}) => {
  // Deciding before the title arrives would take this rule, and leave the link in the first profile.
  await saveLinkRule(first, "acme", "site", "acme.example", "no-such-profile");
  await saveLinkRule(first, "quarterly", "title", "quarterly", secondId);

  openFromApp(LATE);

  await wait.poll(() => copies(second, LATE)).toBe(1);
  await wait.poll(() => copies(first, LATE)).toBe(0);
  expect(await copies(second, LATE)).toBe(1);
});

test("with links turned off, a link stays where it landed", async ({
  profiles: { first, second, openFromApp },
}) => {
  await send(first, { do: "links", on: false });
  openFromApp(REPORT);
  // Until the page has started, turning links on would count it as a link that arrived with them on.
  await wait.poll(() => hasLoaded(first, REPORT)).toBe(true);

  // Once a later link has gone, the earlier one would have too.
  await send(first, { do: "links", on: true });
  openFromApp(INVOICES);
  await wait.poll(() => copies(second, INVOICES)).toBe(1);
  await wait.poll(() => copies(first, INVOICES)).toBe(0);

  expect(await copies(first, REPORT)).toBe(1);
  expect(await copies(second, REPORT)).toBe(0);
});
