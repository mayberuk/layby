import { chromium, expect, type BrowserContext } from "@playwright/test";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

declare const registration: { active: { state: string } | null };
declare const chrome: {
  developerPrivate: {
    updateProfileConfiguration(change: { inDeveloperMode: boolean }): Promise<void>;
    reload(id: string): Promise<void>;
  };
};

export const chromiumProgram: string = chromium.executablePath();

export function idFromKey(extensionFolder: string): string {
  const manifest = readFileSync(join(extensionFolder, "manifest.json"), "utf8");
  const { key } = JSON.parse(manifest) as { key: string };
  const hash = createHash("sha256").update(Buffer.from(key, "base64")).digest("hex");
  return hash
    .slice(0, 32)
    .replace(/./g, (digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)));
}

// Chrome deletes an extension loaded over the debugging connection when it next starts, unless it
// was reloaded since. The reload records it as "Load unpacked" does.
async function loadUnpacked(context: BrowserContext, extensionFolder: string): Promise<void> {
  const page = await context.newPage();
  await page.goto("chrome://extensions");
  await page.evaluate(() =>
    chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }),
  );
  const browser = context.browser();
  if (!browser) throw new Error("This Chromium has no debugging connection.");
  const session = await browser.newBrowserCDPSession();
  const loading = context.waitForEvent("serviceworker");
  const { id } = await session.send("Extensions.loadUnpacked", { path: extensionFolder });
  await loading;
  const reloading = context.waitForEvent("serviceworker");
  await page.evaluate((extension) => chrome.developerPrivate.reload(extension), id);
  const worker = await reloading;
  // Closed any sooner, Chrome may not have saved which events start this code.
  await expect.poll(() => worker.evaluate(() => registration.active?.state)).toBe("activated");
}

/**
 * A new browser data folder whose profiles have the extension installed as "Load unpacked". Chrome
 * installs it itself, because macOS signs these settings and drops any that a test writes.
 */
export async function throwawayBrowserFolder(
  extensionFolder: string,
  profiles: string[],
  folder = mkdtempSync(join(tmpdir(), "layby-")),
  environment?: Record<string, string>,
): Promise<string> {
  for (const profile of profiles) {
    const context = await chromium.launchPersistentContext(folder, {
      executablePath: chromiumProgram,
      headless: false,
      ignoreDefaultArgs: ["--disable-extensions"],
      args: [`--profile-directory=${profile}`, "--enable-unsafe-extension-debugging"],
      env: environment ?? (await screen()),
    });
    try {
      await loadUnpacked(context, extensionFolder);
    } finally {
      await context.close();
    }
  }
  return folder;
}

let display: Promise<string> | undefined;

/**
 * The environment for a visible browser, which these tests need: headless Chromium refuses to pass
 * a second start on to the running one.
 */
export async function screen(): Promise<Record<string, string>> {
  const environment = { ...process.env } as Record<string, string>;
  if (process.platform === "darwin") return environment;
  delete environment.WAYLAND_DISPLAY;
  display ??= startXvfb();
  return { ...environment, DISPLAY: await display };
}

function startXvfb(): Promise<string> {
  const server = spawn("Xvfb", ["-displayfd", "3", "-nolisten", "tcp"], {
    stdio: ["ignore", "ignore", "ignore", "pipe"],
  });
  // A Playwright worker is one process, and Xvfb would outlive it.
  process.once("exit", () => server.kill());
  return new Promise((resolve, reject) => {
    let printed = "";
    server.stdio[3]?.on("data", (chunk) => {
      printed += String(chunk);
      if (printed.includes("\n")) resolve(`:${printed.trim()}`);
    });
    server.once("error", (error: NodeJS.ErrnoException) => {
      reject(error.code === "ENOENT" ? new Error("Install Xvfb to run the profile tests.") : error);
    });
    server.once("exit", (code) => reject(new Error(`Xvfb stopped early with code ${code}.`)));
  });
}
