import * as v from "valibot";
import { refusal } from "./tabs";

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

async function colourBadge(): Promise<void> {
  await chrome.action.setBadgeBackgroundColor({ color: "#0c0a08" });
  await chrome.action.setBadgeTextColor({ color: "#e4f222" });
}

type Badge = { snoozeDot: boolean; waitingCount: number };

async function updateBadge(change: Partial<Badge>): Promise<void> {
  await chrome.storage.session.set<Badge>(change);
  const { snoozeDot, waitingCount } = await chrome.storage.session.get<Partial<Badge>>([
    "snoozeDot",
    "waitingCount",
  ]);
  const text = waitingCount ? String(waitingCount) : snoozeDot ? "•" : "";
  if (text) await colourBadge();
  await chrome.action.setBadgeText({ text });
}

export function markToolbar(on: boolean): Promise<void> {
  return updateBadge({ snoozeDot: on });
}

export function markWaiting(count: number): Promise<void> {
  return updateBadge({ waitingCount: count });
}

export async function markTab(tabId: number, on: boolean): Promise<void> {
  try {
    if (on) await colourBadge();
    // Omitting text restores the shared badge. An empty string would hide it.
    await chrome.action.setBadgeText(on ? { tabId, text: "•" } : { tabId });
  } catch (error) {
    if (refusal(error) !== "gone") throw error;
  }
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
