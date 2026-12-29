import type { Card } from "../tabs/messages";

export type { Card };

export async function showCard(tabId: number, card: Card): Promise<boolean> {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["card.js"] });
    await chrome.tabs.sendMessage(tabId, card);
    return true;
  } catch {
    return false;
  }
}

export function onCard(listener: (card: Card) => void): void {
  chrome.runtime.onMessage.addListener((card: Card) => {
    listener(card);
  });
}
