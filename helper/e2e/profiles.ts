import { chromium, expect, test as base, type BrowserContext, type Worker } from "@playwright/test";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { FromHelper, SharedCopy } from "@layby/shared/protocol";

import { chromiumProgram, idFromKey, screen, throwawayBrowserFolder } from "./chromium";

declare const chrome: {
  storage: { local: { get(key: string): Promise<{ profile?: { id: string; name: string } }> } };
};

type Answer = Extract<FromHelper, { type: "answer" }>;
type Received = FromHelper | { type: "disconnected"; why?: string };

// The test extension puts these on its global object.
declare function ask(to: string, url: string): Promise<Answer>;
declare function share(shared: SharedCopy): Promise<void>;
declare function received(): Received[];
declare function tabs(): Promise<string[]>;
declare function closeWindows(): Promise<void>;

const extension = fileURLToPath(new URL("test-extension", import.meta.url));
const helper = fileURLToPath(new URL("../dist/layby-helper", import.meta.url));

type Member = {
  id: string;
  /** What the others list this profile as. */
  name: string;
  ask(to: string, url: string): Promise<Answer>;
  share(shared: SharedCopy): Promise<void>;
  received(): Promise<Received[]>;
  tabs(): Promise<string[]>;
  closeWindows(): Promise<void>;
  stopBackground(): Promise<void>;
};

type LocalState = { profile: { info_cache: Record<string, { name: string }> } };

type Profiles = {
  folder: string;
  first: Member;
  /** Opens "Profile 1", for the first time or again. */
  openSecond: () => Promise<Member>;
};

// Waits end with the test's own time limit, not a shorter one.
const poll = expect.configure({ timeout: 0 }).poll;

const savedProfile = async (worker: Worker) =>
  (await worker.evaluate(() => chrome.storage.local.get("profile"))).profile;

async function members(context: BrowserContext) {
  const browser = context.browser();
  if (!browser) throw new Error("This Chromium has no debugging connection.");
  const session = await browser.newBrowserCDPSession();
  const backgrounds = async () => {
    const { targetInfos } = await session.send("Target.getTargets");
    return targetInfos.filter(({ type }) => type === "service_worker").map((info) => info.targetId);
  };

  // Both profiles' workers are in this one context. A stopped one answers nothing until Chrome
  // starts it again, so each is asked which profile it is only once.
  const owners = new WeakMap<Worker, string>();
  async function workerOf(id: string): Promise<Worker> {
    let found: Worker | undefined;
    const look = async () => {
      for (const worker of context.serviceWorkers()) {
        if (owners.has(worker)) continue;
        const profile = await savedProfile(worker).catch(() => undefined);
        if (profile) owners.set(worker, profile.id);
      }
      return (found = context.serviceWorkers().findLast((worker) => owners.get(worker) === id));
    };
    await poll(look).toBeDefined();
    return found!;
  }

  return async function member(start: () => Promise<Worker>, name: string): Promise<Member> {
    const before = await backgrounds();
    const worker = await start();
    // The worker can appear before its script has run.
    const settled = () =>
      worker.evaluate(
        () =>
          typeof received === "function" &&
          received().some(({ type }) => type === "welcome" || type === "disconnected"),
      );
    await poll(settled).toBe(true);
    const started = (await backgrounds()).filter((target) => !before.includes(target));
    const { id } = (await savedProfile(worker))!;
    owners.set(worker, id);
    return {
      id,
      name,
      ask: async (to, url) =>
        (await workerOf(id)).evaluate(([other, address]) => ask(other, address), [
          to,
          url,
        ] as const),
      share: async (shared) => (await workerOf(id)).evaluate((copy) => share(copy), shared),
      received: async () => (await workerOf(id)).evaluate(() => received()),
      tabs: async () => (await workerOf(id)).evaluate(() => tabs()),
      async closeWindows() {
        const current = await workerOf(id);
        await current
          .evaluate(() => closeWindows())
          .catch((error: Error) => {
            // The profile can be gone before it replies.
            if (!error.message.includes("closed")) throw error;
          });
      },
      async stopBackground() {
        // Chrome can ignore a close that reaches a busy worker, so each look asks again.
        const left = async () => {
          const running = (await backgrounds()).filter((target) => started.includes(target));
          for (const targetId of running) {
            await session.send("Target.closeTarget", { targetId }).catch(() => {});
          }
          return running;
        };
        await poll(left).toEqual([]);
      },
    };
  };
}

async function usingProfiles(
  folder: string,
  environment: Record<string, string>,
  use: (profiles: Profiles) => Promise<void>,
) {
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
  try {
    const member = await members(context);
    const localState = readFileSync(join(folder, "Local State"), "utf8");
    const { info_cache } = (JSON.parse(localState) as LocalState).profile;
    const first = await member(
      async () => context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker")),
      info_cache["Default"]!.name,
    );
    const openSecond = () =>
      member(async () => {
        const coming = context.waitForEvent("serviceworker", { timeout: 0 });
        // No sandbox, as Playwright starts the first one, where the system forbids Chromium's.
        const args = ["--no-sandbox", `--user-data-dir=${folder}`, "--profile-directory=Profile 1"];
        starts.push(spawn(chromiumProgram, args, { stdio: "ignore", env: environment }));
        return coming;
      }, info_cache["Profile 1"]!.name);
    await use({ folder, first, openSecond });
  } finally {
    for (const start of starts) start.kill();
    await context.close();
  }
}

export const test = base.extend<{
  allowed: string;
  profiles: Profiles;
  otherBrowser: Profiles & {
    chromeFolder: string;
    usingChrome: (use: (profiles: Profiles) => Promise<void>) => Promise<void>;
  };
}>({
  /** The extension id the helper is installed for. */
  allowed: [idFromKey(extension), { option: true }],
  profiles: async ({ allowed }, use) => {
    const folder = mkdtempSync(join(tmpdir(), "layby-"));
    try {
      const environment = await screen();
      await throwawayBrowserFolder(extension, ["Default", "Profile 1"], folder, environment);
      execFileSync(helper, ["install", "--extension", allowed, "--browser-folder", folder]);
      await usingProfiles(folder, environment, use);
    } finally {
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    }
  },
  otherBrowser: async ({ allowed }, use) => {
    const root = mkdtempSync(join(tmpdir(), "layby-browsers-"));
    const config = join(root, "config");
    const support =
      process.platform === "darwin" ? join(root, "Library", "Application Support") : config;
    const chromeFolder = join(
      support,
      process.platform === "darwin" ? "Google/Chrome" : "google-chrome",
    );
    const folder = join(support, "net.imput.helium");
    const environment = {
      ...(await screen()),
      HOME: root,
      XDG_CONFIG_HOME: config,
      HELIUM_CONFIG_HOME: config,
    };
    try {
      mkdirSync(chromeFolder, { recursive: true });
      execFileSync(helper, ["install", "--extension", allowed, "--browser-folder", chromeFolder]);
      await throwawayBrowserFolder(extension, ["Default", "Profile 1"], folder, environment);
      const manifest = "NativeMessagingHosts/layby.helper.json";
      mkdirSync(join(folder, "NativeMessagingHosts"), { recursive: true });
      // Chromium stands in for Helium and needs a copy of the host manifest Helium would find.
      copyFileSync(join(chromeFolder, manifest), join(folder, manifest));
      await usingProfiles(folder, environment, async (profiles) =>
        use({
          ...profiles,
          chromeFolder,
          async usingChrome(useChrome) {
            await throwawayBrowserFolder(extension, ["Default"], chromeFolder, environment);
            await usingProfiles(chromeFolder, environment, useChrome);
          },
        }),
      );
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  },
});
