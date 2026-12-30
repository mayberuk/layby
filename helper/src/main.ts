import { statSync } from "node:fs";
import { resolve } from "node:path";
import { EXTENSION_ID } from "@layby/shared/protocol";

import { checkBrowser } from "./check";
import { connect } from "./connect";
import {
  installFor,
  knownBrowserFolders,
  programPath,
  readRegistration,
  uninstallFrom,
} from "./install";
import { prepareRestart } from "./restart";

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
  const targets = folders(folder);
  const restart = prepareRestart(targets.flatMap((path) => readRegistration(path) ?? []));
  installFor(targets, extension, program);
  restart();
  for (const path of targets) process.stdout.write(`Installed in ${path}\n`);
}

function uninstall(folder?: string) {
  for (const path of folders(folder)) {
    const result = uninstallFrom(path) ? "Uninstalled from" : "Nothing to uninstall in";
    process.stdout.write(`${result} ${path}\n`);
  }
}

async function check(folder?: string) {
  for (const path of folders(folder)) {
    process.stdout.write((await checkBrowser(path)).join("\n") + "\n");
  }
}

const [command, ...args] = process.argv.slice(2);
if (command === "connect" || command === "connect-v2") {
  if (!args[0]) usage();
  await connect(resolve(args[0]), args[1] ?? "", command === "connect-v2");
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
    else if (command === "check") await check(folder);
    else usage();
  } catch (error) {
    fail(error instanceof Error ? error.message : "Couldn't update Layby.");
  }
}
