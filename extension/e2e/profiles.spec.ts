import {
  chromium,
  expect,
  test,
  type BrowserContext,
  type Page,
  type Worker,
} from "@playwright/test";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  chromiumProgram,
  idFromKey,
  screen,
  throwawayBrowserFolder,
} from "../../helper/e2e/chromium.ts";

const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));
const helper = fileURLToPath(new URL("../../helper/dist/layby-helper", import.meta.url));

// Waits end with the test's own time limit, not a shorter one.
const wait = expect.configure({ timeout: 0 });

const siteRule = (id: string) => ({
  id,
  when: "tab",
  any: false,
  conditions: [{ look: "site", value: `${id}.example` }],
  then: { close: 24 * 3_600_000 },
});

async function edit(page: Page, change: object) {
  const answer = await page.evaluate(
    (asked) => chrome.runtime.sendMessage<object, unknown>({ do: "edit", edit: asked }),
    change,
  );
  expect(answer).toMatchObject({ ok: true });
}

const addRule = (page: Page, id: string) => edit(page, { type: "save-rule", rule: siteRule(id) });
const deleteRule = (page: Page, id: string) => edit(page, { type: "delete-rule", id });

async function showsRules(page: Page, ...ids: string[]) {
  const rows = page.locator("[data-rule]");
  await wait(rows).toHaveCount(ids.length);
  for (const id of ids) await wait(rows.filter({ hasText: `${id}.example` })).toHaveCount(1);
}

const line = (page: Page) => page.locator("[data-sharing]");
const tryAgain = (page: Page) => line(page).getByRole("button", { name: "Try again" });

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

type LocalState = { profile: { info_cache: Record<string, { name: string }> } };

test(
  "rules made apart in two profiles are shared, and later changes reach the other",
  { tag: "@smoke" },
  async () => {
    test.slow();
    const folder = await throwawayBrowserFolder(build, ["Default", "Profile 1"]);
    const environment = await screen();
    const context = await chromium.launchPersistentContext(folder, {
      executablePath: chromiumProgram,
      headless: false,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: [
        // Without this, the profile installed last is the one that opens.
        "--profile-directory=Default",
        // No test address leaves the computer.
        "--host-resolver-rules=MAP * ~NOTFOUND",
        // Playwright's own list keeps a profile loaded after its last window closes. The last of
        // each switch wins.
        "--disable-features=",
        "--enable-features=DestroyProfileOnBrowserClose",
      ],
      env: environment,
    });
    const starts: ChildProcess[] = [];

    async function openSecond(): Promise<Page> {
      const coming = context.waitForEvent("serviceworker", { timeout: 0 });
      // No sandbox, as Playwright starts the first one, where the system forbids Chromium's.
      const args = ["--no-sandbox", `--user-data-dir=${folder}`, "--profile-directory=Profile 1"];
      starts.push(spawn(chromiumProgram, args, { stdio: "ignore", env: environment }));
      return openRules(context, await coming);
    }

    try {
      const localState = readFileSync(join(folder, "Local State"), "utf8");
      const { info_cache } = (JSON.parse(localState) as LocalState).profile;
      const firstName = info_cache["Default"]!.name;
      const secondName = info_cache["Profile 1"]!.name;
      const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
      const first = await openRules(context, worker);
      await wait(line(first)).toContainText("Rules not shared");
      await addRule(first, "mail");
      const second = await openSecond();
      await wait(line(second)).toContainText("Rules not shared");
      await addRule(second, "docs");

      execFileSync(helper, ["install", "--browser-folder", folder]);
      await tryAgain(first).press("Enter");
      await wait(line(first)).toHaveText("No other profile has Layby yet");
      await wait(line(first)).toBeFocused();
      await tryAgain(second).press("Enter");

      await wait(line(second)).toHaveText(`Shared with ${firstName}`);
      await wait(line(first)).toHaveText(`Shared with ${secondName}`);
      await showsRules(first, "mail", "docs");
      await showsRules(second, "mail", "docs");

      await addRule(first, "chat");
      await showsRules(second, "mail", "docs", "chat");
      await deleteRule(second, "mail");
      await showsRules(first, "docs", "chat");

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
      await addRule(first, "news");

      await showsRules(await openSecond(), "docs", "chat", "news");
    } finally {
      for (const start of starts) start.kill();
      await context.close();
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    }
  },
);
