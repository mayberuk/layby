import * as v from "valibot";

const RELOADED_FOR = "reloadedFor";
const NEW_VERSION = "newVersion";
// The running code asks this of the page in the replaced files, so it can never change.
const ASK = "version on disk";

export const ownVersion = (): string => chrome.runtime.getManifest().version;

/**
 * The version in the manifest file as it is now, or null if it can't be read. Chrome keeps giving
 * running code the manifest it loaded, so a new hidden page reads the file.
 */
export async function versionOnDisk(): Promise<string | null> {
  // One may be left from a look that Chrome stopped part way.
  await chrome.offscreen
    .createDocument({
      url: "version.html",
      reasons: ["DOM_SCRAPING"],
      justification: "Reads Layby's own manifest, to see whether its files were replaced.",
    })
    .catch(() => {});
  try {
    const answer: unknown = await Promise.race([
      chrome.runtime.sendMessage(ASK),
      new Promise((resolve) => setTimeout(resolve, 10_000, null)),
    ]);
    const read = v.safeParse(v.string(), answer);
    return read.success ? read.output : null;
  } catch {
    return null;
  } finally {
    await chrome.offscreen.closeDocument().catch(() => {});
  }
}

export function onVersionAsked(read: () => Promise<string | null>): void {
  chrome.runtime.onMessage.addListener((message: unknown, _sender, sendResponse) => {
    if (message !== ASK) return false;
    void read().then(sendResponse, () => sendResponse(null));
    return true;
  });
}

/** When `version` was first noted in the files, noting it now if it's new. */
export async function firstSeen(version: string, now: number): Promise<number> {
  const { [NEW_VERSION]: kept } = await chrome.storage.session.get(NEW_VERSION);
  const read = v.safeParse(v.object({ version: v.string(), at: v.number() }), kept);
  if (read.success && read.output.version === version) return read.output.at;
  await chrome.storage.session.set({ [NEW_VERSION]: { version, at: now } });
  return now;
}

/** Call when the files hold the running version again, so that any other can be reloaded for. */
export async function forgetNewVersion(): Promise<void> {
  await chrome.storage.session.remove(NEW_VERSION);
  await chrome.storage.local.remove(RELOADED_FOR);
}

/**
 * Reloads Layby to get `version`, once. A reload that didn't bring it mustn't be tried again.
 */
export async function reloadFor(version: string): Promise<void> {
  const { [RELOADED_FOR]: kept } = await chrome.storage.local.get(RELOADED_FOR);
  const last = v.safeParse(v.string(), kept);
  if (last.success && last.output === version) return;
  // Saved first: without it, a failed reload would repeat for ever.
  await chrome.storage.local.set({ [RELOADED_FOR]: version });
  chrome.runtime.reload();
}
