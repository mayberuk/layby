import { statSync } from "node:fs";
import { homedir } from "node:os";
import { resolve } from "node:path";
import { EXTENSION_ID } from "@layby/shared/protocol";

import { connect } from "./connect";
import { browserFolders, installIn, programPath, uninstallFrom } from "./install";

function usage(): never {
  console.error("layby-helper install [--extension <id>] [--browser-folder <folder>]");
  console.error("layby-helper uninstall [--browser-folder <folder>]");
  process.exit(2);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function folders(folder?: string): string[] {
  const system = process.platform === "darwin" ? "darwin" : "linux";
  const candidates = folder
    ? [resolve(folder)]
    : browserFolders(system, homedir(), process.env.XDG_CONFIG_HOME);
  const found = candidates.filter((path) =>
    statSync(path, { throwIfNoEntry: false })?.isDirectory(),
  );
  if (!found.length) fail("No Chrome or Chromium found. Name its folder with --browser-folder.");
  return found;
}

function install(extension: string, folder?: string) {
  const program = programPath(process.argv0, process.env.PATH ?? "", process.execPath);
  for (const path of folders(folder)) {
    installIn(path, extension, program);
    process.stdout.write(`Installed in ${path}\n`);
  }
}

function uninstall(folder?: string) {
  for (const path of folders(folder)) {
    const result = uninstallFrom(path) ? "Uninstalled from" : "Nothing to uninstall in";
    process.stdout.write(`${result} ${path}\n`);
  }
}

const [command, ...args] = process.argv.slice(2);
if (command === "connect") {
  if (!args[0]) usage();
  await connect(resolve(args[0]), args[1] ?? "");
} else {
  let extension: string | undefined;
  let folder: string | undefined;
  for (let i = 0; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (flag === "--extension" && command === "install" && !extension) {
      if (!value || value.startsWith("--")) fail("Add --extension with Layby's id.");
      extension = value;
    } else if (flag === "--browser-folder" && !folder && value && !value.startsWith("--")) {
      folder = value;
    } else usage();
  }
  try {
    if (command === "install") install(extension ?? EXTENSION_ID, folder);
    else if (command === "uninstall") uninstall(folder);
    else usage();
  } catch (error) {
    fail(error instanceof Error ? error.message : "Couldn't update Layby.");
  }
}
