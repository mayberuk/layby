import { statSync } from "node:fs";

import { resolve } from "node:path";
import { EXTENSION_ID } from "@layby/shared/protocol";

import { connect } from "./connect";
import { installIn, knownBrowserFolders, programPath, uninstallFrom } from "./install";
import { readSavedProfiles } from "./records";

function usage(): never {
  console.error("layby-helper install [--extension <id>] [--browser-folder <folder>]");
  console.error("layby-helper uninstall [--browser-folder <folder>]");
  console.error("layby-helper check [--browser-folder <folder>]");
  process.exit(2);
}

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function folders(folder?: string): string[] {
  const candidates = folder ? [resolve(folder)] : knownBrowserFolders();
  const found = candidates.filter((path) =>
    statSync(path, { throwIfNoEntry: false })?.isDirectory(),
  );
  if (!found.length) fail("No supported browser found. Name its folder with --browser-folder.");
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

function check(folder?: string) {
  for (const path of folders(folder)) {
    process.stdout.write(`${path}\n`);
    for (const profile of readSavedProfiles(path)) {
      if (!profile.folder || profile.lookup === "folder") {
        process.stdout.write(
          `  ${profile.name}: Could not find the profile folder. Install the helper for this browser and reload Layby.\n`,
        );
      } else if (profile.lookup === "name") {
        process.stdout.write(
          `  ${profile.name}: Could not read the browser's profile name. Open the profile in the browser and reload Layby.\n`,
        );
      }
    }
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
    else if (command === "check") check(folder);
    else usage();
  } catch (error) {
    fail(error instanceof Error ? error.message : "Couldn't update Layby.");
  }
}
