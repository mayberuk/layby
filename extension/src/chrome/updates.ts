import * as v from "valibot";

const RELOADED_FOR = "reloadedFor";

export const ownVersion = (): string => chrome.runtime.getManifest().version;

/**
 * Reloads Layby to get `version`, once. A reload that didn't bring it, such as for a copy in
 * another folder, mustn't be tried again.
 */
export async function reloadFor(version: string): Promise<void> {
  const { [RELOADED_FOR]: kept } = await chrome.storage.local.get(RELOADED_FOR);
  const last = v.safeParse(v.string(), kept);
  if (last.success && last.output === version) return;
  // Saved first: without it, a failed reload would repeat for ever.
  await chrome.storage.local.set({ [RELOADED_FOR]: version });
  chrome.runtime.reload();
}
