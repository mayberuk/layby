export const laybyVersion = (): string => chrome.runtime.getManifest().version;

/** The keys as Chrome writes them for this computer, empty where none is set. */
export async function shortcuts(): Promise<{ open: string; snooze: string }> {
  const all = await chrome.commands.getAll();
  const keyOf = (name: string) => all.find((one) => one.name === name)?.shortcut ?? "";
  return { open: keyOf("_execute_action"), snooze: keyOf("snooze") };
}

export async function openShortcuts(): Promise<void> {
  await chrome.tabs.create({ url: "chrome://extensions/shortcuts" });
}
