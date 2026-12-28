import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

// Anything that vanishes or can't be read counts as empty.
function list(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

// LevelDB logs are 32 KiB blocks, and a value that runs on has a 7-byte header in the next one.
function joined(log: Buffer): Buffer {
  const blocks = [log.subarray(0, 32768)];
  for (let at = 32768; at < log.length; at += 32768) {
    blocks.push(log.subarray(at + 7, at + 32768));
  }
  return Buffer.concat(blocks);
}

function contains(file: string, wanted: string): boolean {
  try {
    const log = readFileSync(file);
    return log.includes(wanted) || joined(log).includes(wanted);
  } catch {
    return false;
  }
}

export function findProfileFolder(
  browserFolder: string,
  extensionId: string,
  mark: string,
): string | null {
  if (!/^[a-p]{32}$/.test(extensionId)) return null;
  const found = list(browserFolder).find((profile) => {
    const settings = join(browserFolder, profile, "Local Extension Settings", extensionId);
    return list(settings).some(
      (file) => file.endsWith(".log") && contains(join(settings, file), mark),
    );
  });
  return found ?? null;
}
