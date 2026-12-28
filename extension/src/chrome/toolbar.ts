import * as v from "valibot";

const WISH = "popupView";
const COMING = "comingBack";

/** Keys of tabs on their way back, which the icon hasn't been marked for. */
export async function comingBack(): Promise<string[]> {
  const { [COMING]: kept } = await chrome.storage.local.get(COMING);
  const read = v.safeParse(v.array(v.string()), kept);
  return read.success ? read.output : [];
}

export async function rememberComingBack(keys: string[]): Promise<void> {
  await chrome.storage.local.set({ [COMING]: keys });
}

export async function markToolbar(on: boolean): Promise<void> {
  if (on) {
    await chrome.action.setBadgeBackgroundColor({ color: "#0c0a08" });
    await chrome.action.setBadgeTextColor({ color: "#e4f222" });
  }
  await chrome.action.setBadgeText({ text: on ? "•" : "" });
}

export function onSnoozeKey(listener: () => void): void {
  chrome.commands.onCommand.addListener((command) => {
    if (command === "snooze") listener();
  });
}

export async function openPopup(view?: "snooze"): Promise<void> {
  if (view) await chrome.storage.session.set({ [WISH]: view });
  else await chrome.storage.session.remove(WISH);
  try {
    await chrome.action.openPopup();
  } catch (error) {
    // Left behind, the wish would change what the next click on the icon shows.
    await chrome.storage.session.remove(WISH);
    throw error;
  }
}

/** The view the popup was asked to show. It's read once. */
export async function popupView(): Promise<"snooze" | null> {
  const { [WISH]: view } = await chrome.storage.session.get(WISH);
  await chrome.storage.session.remove(WISH);
  return view === "snooze" ? view : null;
}
