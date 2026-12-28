import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { readlinkSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";

// A browser that hasn't ended by now is taken to be the running browser itself.
const STARTED_AFTER = 5_000;

function parentPath(): string {
  if (process.platform === "darwin") {
    const ps = ["-o", "comm=", "-p", String(process.ppid)];
    return execFileSync("/bin/ps", ps, { encoding: "utf8" }).trim();
  }
  // Linux adds the suffix once a browser update has replaced the running file.
  return readlinkSync(`/proc/${process.ppid}/exe`).replace(/ \(deleted\)$/, "");
}

export function parentProgram(): string | null {
  try {
    const program = parentPath();
    return isAbsolute(program) && statSync(program).isFile() ? program : null;
  } catch {
    return null;
  }
}

export function openArguments(browserFolder: string, profileFolder: string, url: string): string[] {
  return [`--user-data-dir=${browserFolder}`, `--profile-directory=${profileFolder}`, url];
}

export function startBrowser(program: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    let child: ChildProcess;
    try {
      child = spawn(program, args, { stdio: "ignore", detached: true });
    } catch {
      resolve(false);
      return;
    }
    const timer = setTimeout(() => resolve(true), STARTED_AFTER);
    const ended = (started: boolean) => {
      clearTimeout(timer);
      resolve(started);
    };
    child.on("error", () => ended(false));
    child.on("exit", (code) => ended(code === 0));
    child.unref();
  });
}

export function webAddress(url: string): string | null {
  try {
    const address = new URL(url);
    return ["http:", "https:"].includes(address.protocol) ? address.href : null;
  } catch {
    return null;
  }
}
