import { accessSync, constants, statSync } from "node:fs";
import { join } from "node:path";
import { PROTOCOL } from "@layby/shared/protocol";

import { readRegistration } from "./install";
import { inspectPeers } from "./peers";
import { readSavedProfiles } from "./records";
import { helperVersion, newerVersion } from "./version";

const installAgain =
  "Run curl -fsSL https://github.com/mayberuk/layby/releases/latest/download/install.sh | sh.";

function runnable(program: string): boolean {
  try {
    accessSync(program, constants.X_OK);
    return statSync(program).isFile();
  } catch {
    return false;
  }
}

export async function checkBrowser(path: string): Promise<string[]> {
  const messages = [path];
  const registration = readRegistration(path);
  if (!registration) {
    messages.push(`  Not installed. ${installAgain}`);
  } else {
    const { program, version } = registration;
    messages.push(`  Installed helper ${version ?? "(version unknown)"} at ${program}`);
    if (!runnable(program)) {
      messages.push(`  The installed program cannot run. ${installAgain}`);
    } else if (!version || newerVersion(helperVersion, version)) {
      messages.push(`  The registered helper needs an update. ${installAgain}`);
    }
  }

  const connected = new Map(
    (await inspectPeers(join(path, "Layby", `v${PROTOCOL}`, "live"))).map((profile) => [
      profile.id,
      profile,
    ]),
  );
  const saved = readSavedProfiles(path);
  const profiles = new Map(saved.map((profile) => [profile.id, profile]));
  const names = new Map([...profiles, ...connected].map(([id, profile]) => [id, profile.name]));
  for (const [id, name] of [...names].sort(([, a], [, b]) => a.localeCompare(b))) {
    messages.push(`  ${name} (${connected.has(id) ? "connected" : "not connected"})`);
    const profile = profiles.get(id);
    if (profile && (!profile.folder || profile.lookup === "folder")) {
      messages.push(
        `    ${name}: Could not find the profile folder. Install the helper for this browser and reload Layby.`,
      );
    } else if (profile?.lookup === "name") {
      messages.push(
        `    ${name}: Could not read the browser's profile name. Open the profile in the browser and reload Layby.`,
      );
    }
  }
  if (registration && !connected.size) {
    messages.push(
      "  No profiles connected. Open a profile with Layby and select Try again in Settings.",
    );
  }
  return messages;
}
