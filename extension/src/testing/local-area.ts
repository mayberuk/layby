/** Chrome's local storage, for tests that may not name `chrome` themselves. */
export const localArea = () => chrome.storage.local;

export const sessionArea = () => chrome.storage.session;

/** Whether this is the current tab of the window used last. */
export async function isInFront(tabId: number): Promise<boolean> {
  const tab = await chrome.tabs.get(tabId);
  return tab.active && (await chrome.windows.getLastFocused()).id === tab.windowId;
}
