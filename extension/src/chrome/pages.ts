import { goToTab } from "./tabs";

export async function openWelcome(): Promise<void> {
  await chrome.tabs.create({ url: chrome.runtime.getURL("welcome.html") });
}

export function onInstalled(listener: () => void): void {
  chrome.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === "install") listener();
  });
}

/** The Rules page is one, and what's typed there is lost when it closes. */
export const isOwnPage = (url: string): boolean => url.startsWith(chrome.runtime.getURL("/"));

/** `at` says what to open, such as "rule=…" or "tab=…". */
export async function openRules(at?: string): Promise<void> {
  const page = chrome.runtime.getURL("rules.html");
  const url = at ? `${page}#${at}` : page;
  const [open] = await chrome.tabs.query({ url: page });
  if (open?.id !== undefined) {
    // Setting the address without a fragment would reload the page and lose what's typed.
    if (at) await chrome.tabs.update(open.id, { url });
    await goToTab(open.id);
    return;
  }
  const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
  await chrome.tabs.create({ url, ...(current && { index: current.index + 1 }) });
}
