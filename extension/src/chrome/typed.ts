import { hasPageAccess } from "./access";

type TextResult = "none" | "text" | "unknown";

// Chrome copies only this function into the page. Keep it self-contained.
export function frameHasText(): boolean {
  if (document.designMode === "on") return true;
  const types = ["text", "search", "email", "tel", "url", "password", "number"];
  const roots: (Document | ShadowRoot)[] = [document];
  for (const root of roots) {
    for (const element of root.querySelectorAll("*")) {
      if (!(element instanceof HTMLElement)) continue;
      if (element instanceof HTMLInputElement && types.includes(element.type)) {
        // A number box gives no value for text it can't read, such as "1e".
        if (element.value || element.validity.badInput) return true;
      }
      if (element.classList.contains("CodeMirror")) return true;
      if ("editContext" in element && element.editContext) return true;
      if (element instanceof HTMLTextAreaElement) {
        if (element.value) return true;
        if (element.checkVisibility({ visibilityProperty: true })) {
          const { width, height } = element.getBoundingClientRect();
          if (width <= 4 || height <= 4 || !element.checkVisibility({ opacityProperty: true })) {
            return true;
          }
        }
      }
      if (element.isContentEditable && element.textContent.trim()) return true;
      const shadow = element.shadowRoot ?? chrome.dom.openOrClosedShadowRoot(element);
      if (shadow) roots.push(shadow);
    }
  }
  return false;
}

async function inspect(tabId: number, skipActive: boolean): Promise<TextResult> {
  if (!(await hasPageAccess())) return "unknown";
  const tab = await chrome.tabs.get(tabId);
  if (
    (skipActive && tab.active) ||
    tab.discarded ||
    tab.status === "unloaded" ||
    !/^https?:\/\//.test(tab.url ?? "")
  )
    return "unknown";

  const [frames, results] = await Promise.all([
    chrome.webNavigation.getAllFrames({ tabId }),
    chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: frameHasText }),
  ]);
  // Chrome silently skips frames the extension cannot enter.
  if (!frames?.length || results.length !== frames.length) return "unknown";
  const missing = new Set(frames.map(({ frameId }) => frameId));
  for (const { frameId, result } of results) {
    if (!missing.delete(frameId) || typeof result !== "boolean") return "unknown";
  }
  return results.some(({ result }) => result) ? "text" : "none";
}

export async function typedText(tabId: number, { skipActive = false } = {}): Promise<TextResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<TextResult>((resolve) => {
    timer = setTimeout(() => resolve("unknown"), 3000);
  });
  try {
    return await Promise.race([inspect(tabId, skipActive), timeout]);
  } catch {
    return "unknown";
  } finally {
    clearTimeout(timer);
  }
}
