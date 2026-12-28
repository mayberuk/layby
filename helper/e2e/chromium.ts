import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const chromiumProgram: string = chromium.executablePath();

export function idFromKey(extensionFolder: string): string {
  const manifest = readFileSync(join(extensionFolder, "manifest.json"), "utf8");
  const { key } = JSON.parse(manifest) as { key: string };
  const hash = createHash("sha256").update(Buffer.from(key, "base64")).digest("hex");
  return hash
    .slice(0, 32)
    .replace(/./g, (digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)));
}

/** A new browser data folder whose profiles have the extension installed as "Load unpacked". */
export function throwawayBrowserFolder(extensionFolder: string, profiles: string[]): string {
  const folder = mkdtempSync(join(tmpdir(), "layby-"));
  const unpacked = { path: extensionFolder, location: 4, creation_flags: 38 };
  const settings = {
    [idFromKey(extensionFolder)]: { ...unpacked, from_webstore: false, disable_reasons: [] },
  };
  const preferences = { extensions: { ui: { developer_mode: true }, settings } };
  for (const profile of profiles) {
    mkdirSync(join(folder, profile));
    writeFileSync(join(folder, profile, "Preferences"), JSON.stringify(preferences));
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
