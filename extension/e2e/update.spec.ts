import { type BrowserContext, chromium, expect, type Page, test } from "@playwright/test";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromiumProgram, screen, throwawayBrowserFolder } from "../../helper/e2e/chromium.ts";
import { servePages } from "../../helper/e2e/page-server.ts";
import { copies, nameProfiles, openPage, send } from "./extension.ts";

const newBuild = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));
const oldBuild = process.env.OLD_BUILD!;
const oldHelper = process.env.OLD_HELPER!;
const soon = expect.configure({ timeout: 30_000 });

const CLOSED = "http://birch.example/closed-before-update";
const TAB_RULE = {
  id: "tab-home",
  when: "tab",
  any: false,
  conditions: [{ look: "site", value: "home.example" }],
  then: { close: 24 * 3_600_000 },
};

type Settings = { linksOn?: boolean; shared: { rules: { id: string }[] } };
const settings = (page: Page) =>
  page.evaluate(
    async () => (await chrome.storage.local.get<{ settings: Settings }>("settings")).settings,
  );
const ruleIds = async (page: Page) =>
  (await settings(page)).shared.rules.map(({ id }) => id).sort();

const closedUrls = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("layby");
      request.addEventListener("success", () => resolve(request.result));
    });
    const all = db.transaction("tabs").objectStore("tabs").getAll();
    await new Promise((resolve) => all.addEventListener("success", resolve));
    db.close();
    return (all.result as { url: string; state: string }[])
      .filter((tab) => tab.state === "closed")
      .map((tab) => tab.url);
  });

const permissions = (page: Page) =>
  page.evaluate(async () => {
    const manifest = chrome.runtime.getManifest();
    const granted = await chrome.permissions.getAll();
    return {
      declared: [...(manifest.permissions ?? [])].sort(),
      grantedPermissions: [...(granted.permissions ?? [])].sort(),
      grantedOrigins: granted.origins ?? [],
      warnings: await chrome.management.getPermissionWarningsByManifest(JSON.stringify(manifest)),
      enabled: (await chrome.management.getSelf()).enabled,
    };
  });

const otherProfile = async (page: Page) => {
  const others = () =>
    page.evaluate(async () => {
      type View = { profiles?: { others: { id: string; name: string; here: boolean }[] } };
      return (await chrome.storage.session.get<View>("profiles")).profiles?.others ?? [];
    });
  await soon.poll(others).toEqual([expect.objectContaining({ here: true })]);
  return (await others())[0]!;
};

const sha = async (path: string) =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");

test("update from 8d4231e over the same folder, keeping the old helper", async () => {
  test.setTimeout(420_000);
  const pages = await servePages();
  const extension = await mkdtemp(join(tmpdir(), "layby-ext-"));
  await cp(oldBuild, extension, { recursive: true });
  const folder = await throwawayBrowserFolder(extension, ["Default", "Profile 1"]);
  await nameProfiles(folder, ["Home", "Acme"]);
  execFileSync(oldHelper, ["install", "--browser-folder", folder]);
  const helperHash = await sha(oldHelper);
  const environment = await screen();
  let context: BrowserContext | undefined;
  const starts: ChildProcess[] = [];
  const failures: string[] = [];

  async function check(label: string, run: () => Promise<unknown>) {
    try {
      await run();
      console.log(`PASS  ${label}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.log(`FAIL  ${label}\n${message}`);
      failures.push(label);
    }
  }

  const launch = async () => {
    context = await chromium.launchPersistentContext(folder, {
      executablePath: chromiumProgram,
      headless: false,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: [
        "--profile-directory=Default",
        `--host-resolver-rules=MAP *.example ${new URL(pages.address("/")).host},MAP * ~NOTFOUND`,
        "--disable-features=HttpsUpgrades",
        "--enable-features=DestroyProfileOnBrowserClose",
      ],
      env: environment,
    });
    return context;
  };
  const startAgain = (profile: string, ...rest: string[]) => {
    const args = ["--no-sandbox", `--user-data-dir=${folder}`, `--profile-directory=${profile}`];
    starts.push(spawn(chromiumProgram, [...args, ...rest], { stdio: "ignore", env: environment }));
  };
  const firstWorker = async () =>
    context!.serviceWorkers()[0] ?? (await context!.waitForEvent("serviceworker"));
  const startSecond = async () => {
    const coming = context!.waitForEvent("serviceworker", { timeout: 60_000 });
    startAgain("Profile 1");
    return openPage(context!, await coming, "rules.html");
  };
  async function reload(page: Page) {
    const coming = context!.waitForEvent("serviceworker", { timeout: 60_000 });
    await page.evaluate(() => chrome.runtime.reload()).catch(() => {});
    return openPage(context!, await coming, "rules.html");
  }

  try {
    console.log("--- before the update (8d4231e build and helper)");
    await launch();
    let first = await openPage(context!, await firstWorker(), "rules.html");
    let second = await startSecond();
    const other = await otherProfile(first);
    await otherProfile(second);
    console.log(`      profiles joined by the helper; the other one is "${other.name}"`);
    const linkRule = {
      id: "link-acme",
      when: "link",
      any: false,
      conditions: [{ look: "site", value: "acme.example" }],
      then: { profile: other.id },
    };
    await send(first, { do: "edit", edit: { type: "save-rule", rule: TAB_RULE } });
    await send(first, { do: "edit", edit: { type: "save-rule", rule: linkRule } });
    await send(first, { do: "links", on: true });
    await send(second, { do: "links", on: true });
    await check("before: both rules are in both profiles", async () => {
      await soon.poll(() => ruleIds(first)).toEqual(["link-acme", "tab-home"]);
      await soon.poll(() => ruleIds(second)).toEqual(["link-acme", "tab-home"]);
    });
    await check("before: links are on in both profiles", async () => {
      expect((await settings(first)).linksOn).toBe(true);
      expect((await settings(second)).linksOn).toBe(true);
    });
    const tab = await first.evaluate(
      async (url) => (await chrome.tabs.create({ url, active: false })).id!,
      CLOSED,
    );
    await soon
      .poll(() => first.evaluate(async (id) => (await chrome.tabs.get(id)).status, tab))
      .toBe("complete");
    await first.evaluate(() => chrome.runtime.sendMessage({ do: "look" }));
    await first.evaluate((id) => chrome.tabs.remove(id), tab);
    await check("before: the closed tab is listed as closed", () =>
      soon.poll(() => closedUrls(first)).toContain(CLOSED),
    );
    await check("before: a link with a rule opens in the other profile", async () => {
      startAgain("Default", "http://acme.example/before");
      await soon.poll(() => copies(second, "http://acme.example/before")).toBe(1);
      await soon.poll(() => copies(first, "http://acme.example/before")).toBe(0);
    });
    const before = await permissions(first);
    console.log(`      permissions before: ${JSON.stringify(before)}`);

    for (const start of starts.splice(0)) start.kill();
    await context!.close();
    for (const name of await readdir(extension)) {
      await rm(join(extension, name), { recursive: true, force: true });
    }
    await cp(newBuild, extension, { recursive: true });
    console.log("--- same extension folder overwritten with the branch build; helper untouched");

    await launch();
    first = await openPage(context!, await firstWorker(), "rules.html");
    console.log(
      `      after restart only, manifest permissions: ${(await permissions(first)).declared.join(", ")}`,
    );
    first = await reload(first);
    second = await reload(await startSecond());
    console.log("      reloaded the extension in both profiles");

    for (const [name, page] of [
      ["first", first],
      ["second", second],
    ] as const) {
      await check(`${name} profile runs the branch build and is enabled`, async () => {
        const now = await permissions(page);
        expect(now.declared).toContain("scripting");
        expect(now.enabled).toBe(true);
      });
      await check(`${name} profile still has the tab rule and the link rule`, () =>
        soon.poll(() => ruleIds(page)).toEqual(["link-acme", "tab-home"]),
      );
      await check(`${name} profile still has links on`, async () =>
        expect((await settings(page)).linksOn).toBe(true),
      );
    }
    await check("both rules show on the Rules page", async () => {
      await soon(first.locator('[data-rule="tab-home"]')).toBeVisible();
      await soon(first.locator('[data-rule="link-acme"]')).toBeVisible();
    });
    await check("the closed tab is still saved as closed", () =>
      soon.poll(() => closedUrls(first)).toContain(CLOSED),
    );
    await check("the closed tab is listed in the popup's Closed tabs", async () => {
      const popup = await openPage(context!, first, "popup.html");
      await popup.getByRole("button", { name: /^Closed tabs/ }).press("Enter");
      await soon(popup.locator("[data-row]").filter({ hasText: "closedbeforeupdate" })).toBeVisible();
      await popup.close();
    });
    await check("the helper is still the 8d4231e one (same file, same bytes, running)", async () => {
      expect(await readFile(join(folder, "Layby", "start"), "utf8")).toContain(oldHelper);
      expect(await sha(oldHelper)).toBe(helperHash);
      await otherProfile(first);
      const running = execFileSync("pgrep", ["-af", `connect ${folder}`]).toString();
      expect(running).toContain(oldHelper);
    });
    await check("sharing: a rule added in the first profile reaches the second", async () => {
      const rule = {
        ...TAB_RULE,
        id: "tab-new",
        conditions: [{ look: "site", value: "new.example" }],
      };
      await send(first, { do: "edit", edit: { type: "save-rule", rule } });
      await soon.poll(() => ruleIds(second)).toContain("tab-new");
    });
    await check("sharing: a rule deleted in the second profile goes from the first", async () => {
      await send(second, { do: "edit", edit: { type: "delete-rule", id: "tab-new" } });
      await soon.poll(() => ruleIds(first)).not.toContain("tab-new");
    });
    await check("a link with a rule still opens in the other profile", async () => {
      startAgain("Default", "http://acme.example/after");
      await soon.poll(() => copies(second, "http://acme.example/after")).toBe(1);
      await soon.poll(() => copies(first, "http://acme.example/after")).toBe(0);
    });
    await check("Move works with the old helper", async () => {
      const address = "http://home.example/moveme";
      const popup = await openPage(context!, first, "popup.html");
      await popup.evaluate((url) => chrome.tabs.create({ url }), address);
      await soon(popup.getByRole("region", { name: "Current tab" })).toContainText("Acme moveme");
      await popup.getByRole("button", { name: "Move", exact: true }).press("Enter");
      await popup.locator("[data-row]").filter({ hasText: "Acme" }).press("Enter");
      await soon(popup.getByRole("status")).toContainText("Moved to Acme.");
      await soon.poll(() => copies(first, address)).toBe(0);
      await soon.poll(() => copies(second, address)).toBe(1);
    });
    const after = await permissions(first);
    console.log(`      permissions after: ${JSON.stringify(after)}`);
    console.log(
      `      required permissions added by the branch: ${after.declared.filter((one) => !before.declared.includes(one)).join(", ") || "none"}`,
    );
    await check("no new permission warning compared with 8d4231e", async () =>
      expect(after.warnings).toEqual(before.warnings),
    );
    await check("website access was not required or granted", async () => {
      expect(after.grantedOrigins).toEqual([]);
    });
  } finally {
    for (const start of starts) start.kill();
    await context?.close();
    await rm(folder, { recursive: true, force: true, maxRetries: 5 });
    await rm(extension, { recursive: true, force: true, maxRetries: 5 });
    await pages.close();
  }
  expect(failures).toEqual([]);
});
