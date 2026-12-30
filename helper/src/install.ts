import {
  chmodSync,
  existsSync,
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
import { delimiter, join, resolve } from "node:path";
import { HELPER_NAME } from "@layby/shared/protocol";
import * as v from "valibot";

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

// Renamed into place, so Chrome never reads half a file.
function replace(file: string, text: string, mode: number) {
  const temporary = `${file}.new`;
  rmSync(temporary, { force: true });
  writeFileSync(temporary, text, { mode, flag: "wx" });
  chmodSync(temporary, mode);
  renameSync(temporary, file);
}

export function installIn(browserFolder: string, extensionId: string, program: string): void {
  if (!new RegExp(`^${EXTENSION_ID}$`).test(extensionId)) {
    throw new Error(`That isn't an extension id: ${extensionId}`);
  }
  if (!existsSync(browserFolder) || !statSync(browserFolder).isDirectory()) {
    throw new Error(`No browser folder at ${browserFolder}`);
  }
  // Chrome needs a full path, and runs the script from a folder of its own choosing.
  const folder = resolve(browserFolder);
  const start = join(laybyFolder(folder), "start");
  mkdirSync(laybyFolder(folder), { recursive: true });
  chmodSync(laybyFolder(folder), 0o700);
  replace(start, `#!/bin/sh\nexec ${quoted(program)} connect ${quoted(folder)} "$@"\n`, 0o700);
  mkdirSync(join(folder, "NativeMessagingHosts"), { recursive: true });
  const contents = {
    name: HELPER_NAME,
    description: "Lets Layby reach your other browser profiles",
    path: start,
    type: "stdio",
    allowed_origins: [`chrome-extension://${extensionId}/`],
  };
  replace(installFile(folder), `${JSON.stringify(contents, null, 2)}\n`, 0o600);
}

// lstat, so a link counts even when it leads nowhere, and is never followed.
const entry = (path: string) => lstatSync(path, { throwIfNoEntry: false });

const isStartScript = (path: string) =>
  (entry(path)?.isFile() ?? false) &&
  /^#!\/bin\/sh\nexec .* connect .* "\$@"\n$/s.test(readFileSync(path, "utf8"));

// --browser-folder can name any folder, so only the two files that make Chrome run the helper are
// removed. The saved profiles and rules stay.
export function uninstallFrom(browserFolder: string): boolean {
  const layby = laybyFolder(browserFolder);
  const start = join(layby, "start");
  const scripts = entry(layby)?.isDirectory() && isStartScript(start) ? [start] : [];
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

export function allowedExtension(browserFolder: string): string | null {
  try {
    const raw: unknown = JSON.parse(readFileSync(installFile(browserFolder), "utf8"));
    const parsed = v.safeParse(InstallFileSchema, raw);
    if (!parsed.success) return null;
    return parsed.output.allowed_origins[0].slice("chrome-extension://".length, -1);
  } catch {
    return null;
  }
}
