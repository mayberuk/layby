import type { Card } from "../tabs/messages";

export type { Card };

export type CardMessage = { id: string; card: Card | null };

export async function showCard(tabId: number, id: string, card: Card): Promise<boolean> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["card.js"] });
    await chrome.tabs.sendMessage(tabId, { id, card } satisfies CardMessage);
    return true;
  } catch {
    return false;
  }
}

/** Until then the tab's title may still be its address. */
export async function isPageLoaded(tabId: number): Promise<boolean> {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  return tab?.status === "complete";
}

export function dismissCard(tabId: number, id: string): void {
  // Navigation may already have taken the listener away.
  void chrome.tabs.sendMessage(tabId, { id, card: null } satisfies CardMessage).catch(() => {});
}

export function onCard(show: (card: Card) => void, dismiss: () => void): void {
  let current: string | undefined;
  chrome.runtime.onMessage.addListener(({ id, card }: CardMessage) => {
    if (card) {
      current = id;
      show(card);
    } else if (current === id) {
      current = undefined;
      dismiss();
    }
  });
}
