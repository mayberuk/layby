export type PageStart = {
  tabId: number;
  /** The address before any redirect, or null when its start was missed. */
  asked: string | null;
  url: string;
  by: "app" | "redirect" | "other";
};

export function startedBy(type: string, qualifiers: string[]): PageStart["by"] {
  // Going back keeps the first visit's labels and adds "forward_back".
  if (qualifiers.includes("forward_back")) return "other";
  if (type === "start_page") return "app";
  return qualifiers.includes("client_redirect") ? "redirect" : "other";
}

/** A frame, or a page Chrome prepares before anyone asks for it, isn't a page starting. */
const isMainPage = (page: { frameId: number; documentLifecycle: string }) =>
  page.frameId === 0 && page.documentLifecycle === "active";

export async function mainDocumentId(tabId: number): Promise<string | undefined> {
  const frames = await chrome.webNavigation.getAllFrames({ tabId }).catch(() => null);
  return frames?.find(isMainPage)?.documentId;
}

export function onPageStart(listener: (start: PageStart) => void): void {
  const asked = new Map<number, string>();
  chrome.webNavigation.onBeforeNavigate.addListener((page) => {
    if (isMainPage(page)) asked.set(page.tabId, page.url);
  });
  chrome.webNavigation.onCommitted.addListener((page) => {
    if (!isMainPage(page)) return;
    const { tabId, url, transitionType, transitionQualifiers } = page;
    const by = startedBy(transitionType, transitionQualifiers);
    listener({ tabId, asked: asked.get(tabId) ?? null, url, by });
    asked.delete(tabId);
  });
}
