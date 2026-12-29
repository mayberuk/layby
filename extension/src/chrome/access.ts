const pages = { origins: ["http://*/*", "https://*/*"] };

export function hasPageAccess(): Promise<boolean> {
  return chrome.permissions.contains(pages);
}

/** Call first in the click handler while Chrome still recognises the gesture. */
export function askPageAccess(): Promise<boolean> {
  return chrome.permissions.request(pages);
}

export function onPageAccess(listener: () => void): () => void {
  const changed = () => listener();
  chrome.permissions.onAdded.addListener(changed);
  chrome.permissions.onRemoved.addListener(changed);
  return () => {
    chrome.permissions.onAdded.removeListener(changed);
    chrome.permissions.onRemoved.removeListener(changed);
  };
}
