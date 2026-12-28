import type { Page } from "@playwright/test";

/** Layby must have made its database already, which it has once its popup lists a tab. */
export async function putClosed(
  page: Page,
  tabs: { url: string; title: string; closedAt: number }[],
): Promise<void> {
  await page.evaluate(async (closed) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("layby");
      // Making an empty database here would leave Layby without its stores.
      request.onupgradeneeded = () => request.transaction?.abort();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const saving = database.transaction("tabs", "readwrite");
    for (const tab of closed) {
      saving.objectStore("tabs").put({
        ...tab,
        key: crypto.randomUUID(),
        version: 1,
        windowId: 1,
        index: 0,
        pinned: false,
        group: null,
        openedAt: tab.closedAt,
        lastUsed: tab.closedAt,
        state: "closed",
        why: { kind: "person" },
      });
    }
    await new Promise<void>((resolve, reject) => {
      saving.oncomplete = () => resolve();
      saving.onabort = () => reject(saving.error);
    });
    database.close();
    const channel = new BroadcastChannel("layby");
    channel.postMessage("closed");
    channel.close();
  }, tabs);
}
