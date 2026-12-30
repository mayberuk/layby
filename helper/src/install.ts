import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { HELPER_NAME } from "@layby/shared/protocol";
import * as v from "valibot";

import { helperVersion } from "./version";

const EXTENSION_ID = "[a-p]{32}";

const InstallFileSchema = v.strictObject({
  name: v.literal(HELPER_NAME),
  description: v.string(),
  path: v.string(),
  type: v.literal("stdio"),
  allowed_origins: v.strictTuple([
    v.pipe(v.string(), v.regex(new RegExp(`^chrome-extension://${EXTENSION_ID}/$`))),
  ]),
});

const installFile = (browserFolder: string) =>
  join(browserFolder, "NativeMessagingHosts", `${HELPER_NAME}.json`);
const laybyFolder = (browserFolder: string) => join(browserFolder, "Layby");
const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

export function browserFolders(
  system: "linux" | "darwin",
  home: string,
  configHome: string | undefined,
  heliumConfigHome?: string,
): string[] {
  if (system === "darwin") {
    const support = join(home, "Library", "Application Support");
    return ["Google/Chrome", "Google/Chrome Beta", "Chromium", "net.imput.helium"].map((name) =>
      join(support, name),
    );
  }
  const config = configHome || join(home, ".config");
  return [
    ...["google-chrome", "google-chrome-beta", "chromium"].map((name) => join(config, name)),
    join(heliumConfigHome || config, "net.imput.helium"),
  ];
}

export function knownBrowserFolders(): string[] {
  return browserFolders(
    process.platform === "darwin" ? "darwin" : "linux",
    homedir(),
    process.env.XDG_CONFIG_HOME,
    process.env.HELIUM_CONFIG_HOME,
  ).map((folder) => resolve(folder));
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// Links stay unresolved, so a package manager can swap the file behind one.
export function programPath(typed: string, path: string, realFile: string): string {
  if (typed.includes("/")) return resolve(typed);
  const found = path
    .split(delimiter)
    .map((folder) => resolve(folder, typed))
    .find(isFile);
  return found ?? realFile;
}

// lstat keeps a symlink as a link when saving an install file for rollback.
const entry = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const description = "Lets Layby reach your other browser profiles";
const word = String.raw`'(?:[^']|'\\'')*'`;
const startPattern = new RegExp(
  String.raw`^#!/bin/sh\nexec (${word}) (connect|connect-v2) (${word}) "\$@"\n$`,
);

type FileChange = { undo(): void; finish(): void };

function makeFolder(path: string, changes: FileChange[], mode?: number) {
  const before = statSync(path, { throwIfNoEntry: false });
  if (!before) {
    mkdirSync(path, { mode });
    changes.push({ undo: () => rmdirSync(path), finish() {} });
  } else if (!before.isDirectory()) {
    throw new Error(`Not a directory: ${path}`);
  }
  if (mode === undefined) return;
  if (before) {
    const oldMode = before.mode & 0o7777;
    changes.push({ undo: () => chmodSync(path, oldMode), finish() {} });
  }
  chmodSync(path, mode);
}

function replace(file: string, text: string, mode: number, changes: FileChange[]) {
  const temporary = `${file}.${process.pid}.new`;
  const backup = `${file}.${process.pid}.previous`;
  const old = entry(file);
  if (old && !old.isFile() && !old.isSymbolicLink()) {
    throw new Error(`Cannot replace ${file}`);
  }
  if (old) linkSync(file, backup);
  let replaced = false;
  changes.push({
    undo() {
      if (!replaced) rmSync(backup, { force: true });
      else if (old) renameSync(backup, file);
      else rmSync(file, { force: true });
    },
    finish() {
      rmSync(backup, { force: true });
      rmSync(`${file}.new`, { force: true });
    },
  });
  try {
    writeFileSync(temporary, text, { mode, flag: "wx" });
    chmodSync(temporary, mode);
    renameSync(temporary, file);
    replaced = true;
  } finally {
    rmSync(temporary, { force: true });
  }
}

export function installFor(browserFolders: string[], extensionId: string, program: string): void {
  if (!new RegExp(`^${EXTENSION_ID}$`).test(extensionId)) {
    throw new Error(`That isn't an extension id: ${extensionId}`);
  }
  const changes: FileChange[] = [];
  try {
    for (const browserFolder of browserFolders) {
      if (!existsSync(browserFolder) || !statSync(browserFolder).isDirectory()) {
        throw new Error(`No browser folder at ${browserFolder}`);
      }
      const folder = resolve(browserFolder);
      const start = join(laybyFolder(folder), "start");
      makeFolder(laybyFolder(folder), changes, 0o700);
      makeFolder(join(folder, "NativeMessagingHosts"), changes);
      replace(
        start,
        `#!/bin/sh\nexec ${quoted(program)} connect-v2 ${quoted(folder)} "$@"\n`,
        0o700,
        changes,
      );
      const contents = {
        name: HELPER_NAME,
        description: `${description} (${helperVersion})`,
        path: start,
        type: "stdio",
        allowed_origins: [`chrome-extension://${extensionId}/`],
      };
      replace(installFile(folder), `${JSON.stringify(contents, null, 2)}\n`, 0o600, changes);
    }
  } catch (error) {
    const failures: unknown[] = [];
    for (const change of changes.reverse()) {
      try {
        change.undo();
      } catch (failure) {
        failures.push(failure);
      }
    }
    if (failures.length) {
      throw new Error(`Could not restore browser registrations: ${failures.join("; ")}`, {
        cause: error,
      });
    }
    throw error;
  }
  for (const change of changes) {
    try {
      change.finish();
    } catch (error) {
      console.error(`Could not remove an install backup: ${String(error)}`);
    }
  }
}

const readStart = (path: string) =>
  entry(path)?.isFile() ? startPattern.exec(readFileSync(path, "utf8")) : null;

// --browser-folder can name any folder, so only the two files that make Chrome run the helper are
// removed. The saved profiles and rules stay.
export function uninstallFrom(browserFolder: string): boolean {
  const layby = laybyFolder(browserFolder);
  const start = join(layby, "start");
  const scripts = entry(layby)?.isDirectory() && readStart(start) ? [start] : [];
  const installs = [installFile(browserFolder), `${installFile(browserFolder)}.new`].filter(entry);
  if (scripts.length === 0 && installs.length === 0) return false;

  // The script goes last, so a removal that stops halfway can be run again.
  for (const path of [...installs, ...scripts]) rmSync(path, { force: true });
  if (scripts.length > 0) {
    try {
      rmdirSync(layby);
    } catch {
      // The saved profiles and rules are still in it.
    }
  }
  return true;
}

function readInstall(browserFolder: string) {
  try {
    const raw: unknown = JSON.parse(readFileSync(installFile(browserFolder), "utf8"));
    const parsed = v.safeParse(InstallFileSchema, raw);
    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
}

export function allowedExtension(browserFolder: string): string | null {
  return (
    readInstall(browserFolder)?.allowed_origins[0].slice("chrome-extension://".length, -1) ?? null
  );
}

export type Registration = {
  program: string;
  folder: string;
  origin: string;
  command: "connect" | "connect-v2";
  version: string | undefined;
};

const unquote = (value: string) => value.slice(1, -1).replaceAll("'\\''", "'");

export function readRegistration(folder: string): Registration | null {
  const install = readInstall(folder);
  if (!install || install.path !== join(laybyFolder(folder), "start")) return null;
  try {
    const start = readStart(install.path);
    if (!start) return null;
    const program = unquote(start[1]!);
    const command = start[2] === "connect-v2" ? "connect-v2" : "connect";
    if (!isAbsolute(program) || unquote(start[3]!) !== folder) return null;
    const version = install.description.startsWith(`${description} (`)
      ? install.description.slice(description.length + 2, -1)
      : undefined;
    return { program, folder, command, version, origin: install.allowed_origins[0] };
  } catch {
    return null;
  }
}
