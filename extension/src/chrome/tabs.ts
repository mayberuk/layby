import type { Group, SavedTab } from "../tabs/saved-tab";

export type LiveTab = {
  tabId: number;
  windowId: number;
  index: number;
  url: string;
  title: string;
  pinned: boolean;
  active: boolean;
  group: Group | null;
  lastAccessed: number;
  /** False while Chrome's status is "unloaded". */
  loaded: boolean;
};

export type Place = Pick<SavedTab, "windowId" | "index" | "pinned" | "group">;

export type Refusal = "gone" | "dragging" | "cannot-open" | "failed";

/** Tabs in normal windows only. Rejects while Chrome quits. */
export async function liveTabs(): Promise<LiveTab[]> {
  const [tabs, groups] = await Promise.all([
    chrome.tabs.query({ windowType: "normal" }),
    chrome.tabGroups.query({}),
  ]);
  const byId = new Map(
    groups.map(({ id, title = "", color, collapsed }) => [id, { id, title, color, collapsed }]),
  );
  return tabs.flatMap((tab) =>
    tab.id === undefined
      ? []
      : {
          tabId: tab.id,
          windowId: tab.windowId,
          index: tab.index,
          url: tab.url || (tab.pendingUrl ?? ""),
          title: tab.title ?? "",
          pinned: tab.pinned,
          active: tab.active,
          group: byId.get(tab.groupId) ?? null,
          lastAccessed: tab.lastAccessed,
          loaded: tab.status !== "unloaded",
        },
  );
}

/** In the window this page belongs to. */
export async function currentTabId(): Promise<number | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab?.id ?? null;
}

export async function currentWindowId(): Promise<number> {
  const { id } = await chrome.windows.getCurrent();
  if (id === undefined) throw new Error("Chrome gave the current window no id");
  return id;
}

/** Opens behind the current tab. */
export async function openTab(where: {
  url: string;
  windowId?: number;
  index?: number;
}): Promise<number> {
  const { id } = await chrome.tabs.create({ ...where, active: false });
  if (id === undefined) throw new Error("Chrome gave the new tab no id");
  return id;
}

/** Stays pending while a page asks "Leave site?". */
export async function removeTab(tabId: number): Promise<void> {
  await chrome.tabs.remove(tabId);
}

export async function setPinned(tabId: number, pinned: boolean): Promise<void> {
  await chrome.tabs.update(tabId, { pinned });
}

async function joinGroup(tabId: number, windowId: number, group: Group): Promise<void> {
  const groups = await chrome.tabGroups.query({});
  if (groups.some((live) => live.id === group.id && live.windowId === windowId)) {
    await chrome.tabs.group({ tabIds: tabId, groupId: group.id });
    return;
  }
  // Without a window, Chrome makes the group in the current one and moves the tab there.
  const tab = await chrome.tabs.get(tabId);
  const groupId = await chrome.tabs.group({
    tabIds: tabId,
    createProperties: { windowId: tab.windowId },
  });
  await chrome.tabGroups.update(groupId, {
    title: group.title,
    color: group.color as `${chrome.tabGroups.Color}`,
    collapsed: group.collapsed,
  });
}

export async function placeTab(tabId: number, place: Place): Promise<void> {
  const there = await chrome.tabs.query({ windowId: place.windowId });
  // Changing window comes first, so it can't undo the pin or the group.
  if (there.length > 0 && !there.some((tab) => tab.id === tabId)) {
    await chrome.tabs.move(tabId, { windowId: place.windowId, index: -1 });
  }
  await chrome.tabs.update(tabId, { pinned: place.pinned });
  if (place.group) await joinGroup(tabId, place.windowId, place.group);
  else await chrome.tabs.ungroup(tabId);
  await chrome.tabs.move(tabId, { index: place.index });
  // Tabs may have closed since the index was noted, and a move past a group's end leaves it.
  if (place.group && (await chrome.tabs.get(tabId)).groupId === -1) {
    await joinGroup(tabId, place.windowId, place.group);
  }
}

export async function goToTab(tabId: number): Promise<void> {
  const tab = await chrome.tabs.update(tabId, { active: true });
  if (tab) await chrome.windows.update(tab.windowId, { focused: true });
}

// Chrome gives no error codes, so these are its messages for an address it won't open.
const REFUSED_ADDRESS =
  /Invalid url|Illegal URL|Cannot navigate to|JavaScript URLs are not allowed in API based extension navigations|I'm afraid I can't do that|Not allowed to load local resource/i;

export function refusal(error: unknown): Refusal {
  const message = error instanceof Error ? error.message : String(error);
  if (/No (tab|window) with id/i.test(message)) return "gone";
  if (message.includes("may be dragging")) return "dragging";
  return REFUSED_ADDRESS.test(message) ? "cannot-open" : "failed";
}

/** Passes the id of a tab Chrome restored, and null for every other change. */
export function onTabChange(listener: (restored: number | null) => void): void {
  const changed = () => listener(null);
  // Only a restored tab has its address the moment it is created.
  chrome.tabs.onCreated.addListener((tab) => listener(tab.url ? (tab.id ?? null) : null));
  chrome.tabs.onUpdated.addListener(changed);
  chrome.tabs.onMoved.addListener(changed);
  chrome.tabs.onActivated.addListener(changed);
  chrome.tabs.onAttached.addListener(changed);
  chrome.tabs.onDetached.addListener(changed);
  chrome.tabs.onRemoved.addListener(changed);
  chrome.tabs.onReplaced.addListener(changed);
  chrome.tabGroups.onUpdated.addListener(changed);
  chrome.tabGroups.onRemoved.addListener(changed);
}
