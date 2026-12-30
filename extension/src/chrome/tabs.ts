import type { Group, SavedTab } from "../tabs/saved-tab";

export type LiveTab = {
  tabId: number;
  windowId: number;
  index: number;
  url: string;
  pendingUrl?: string;
  title: string;
  pinned: boolean;
  active: boolean;
  group: Group | null;
  /** False while Chrome's status is "unloaded". */
  loaded: boolean;
  audible: boolean;
  /** The id of the tab this one was opened from. */
  opener: number | null;
};

/** `restored` is the id of a tab Chrome restored, and `moved` of one that changed place or group. */
export type TabChange = { restored?: number; moved?: number };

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
          pendingUrl: tab.pendingUrl,
          title: tab.title ?? "",
          pinned: tab.pinned,
          active: tab.active,
          group: byId.get(tab.groupId) ?? null,
          loaded: tab.status !== "unloaded",
          audible: tab.audible ?? false,
          opener: tab.openerTabId ?? null,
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

async function openWindow(url: string, focused: boolean): Promise<number> {
  const opened = await chrome.windows.create({ url, focused });
  const id = opened?.tabs?.[0]?.id;
  if (id === undefined) throw new Error("Chrome gave the new window no tab");
  return id;
}

/** Opens behind the current tab, or in a window of its own when the profile has none. */
export async function openTab(where: {
  url: string;
  windowId?: number;
  index?: number;
}): Promise<number> {
  if (where.windowId === undefined) {
    const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
    if (windows.length === 0) return openWindow(where.url, false);
  }
  const { id } = await chrome.tabs.create({ ...where, active: false });
  if (id === undefined) throw new Error("Chrome gave the new tab no id");
  return id;
}

/** Opens as the current tab in the opener’s window, or the window used last. */
export async function openInFront(
  url: string,
  opener?: Pick<LiveTab, "tabId" | "windowId">,
): Promise<number> {
  // Rejects when the profile has no normal window.
  const windowId =
    opener?.windowId ??
    (await chrome.windows.getLastFocused({ windowTypes: ["normal"] }).catch(() => null))?.id;
  if (windowId === undefined) return openWindow(url, true);
  const { id } = await chrome.tabs.create({
    url,
    windowId,
    active: true,
    openerTabId: opener?.tabId,
  });
  if (id === undefined) throw new Error("Chrome gave the new tab no id");
  await chrome.windows.update(windowId, { focused: true });
  return id;
}

/** Stays pending while a page asks "Leave site?". */
export async function removeTab(tabId: number): Promise<void> {
  await chrome.tabs.remove(tabId);
}

export async function setPinned(tabId: number, pinned: boolean): Promise<void> {
  await chrome.tabs.update(tabId, { pinned });
}

/** The tab's id afterwards, which Chrome may change, or null when Chrome won't unload it. */
export async function unloadTab(tabId: number): Promise<number | null> {
  try {
    // Chrome refuses to unload a tab twice.
    if ((await chrome.tabs.get(tabId)).status === "unloaded") return tabId;
    return (await chrome.tabs.discard(tabId))?.id ?? null;
  } catch {
    return null;
  }
}

type Look = Partial<Pick<Group, "title" | "color" | "collapsed">>;

/** Changes only what is given. */
export async function setGroup(groupId: number, look: Look): Promise<void> {
  const color = look.color as `${chrome.tabGroups.Color}` | undefined;
  await chrome.tabGroups.update(groupId, { ...look, color });
}

/** Into the group with this id, or a new one. Returns the group's id. */
export async function groupTabs(
  tabIds: number[],
  into: number | (Required<Look> & { windowId: number }),
): Promise<number> {
  const ids = tabIds as [number, ...number[]];
  if (typeof into === "number") return chrome.tabs.group({ tabIds: ids, groupId: into });
  const { windowId, ...look } = into;
  const groupId = await chrome.tabs.group({ tabIds: ids, createProperties: { windowId } });
  await setGroup(groupId, look);
  return groupId;
}

export async function moveTab(tabId: number, index: number): Promise<void> {
  await chrome.tabs.move(tabId, { index });
}

export async function moveGroup(groupId: number, index: number): Promise<void> {
  await chrome.tabGroups.move(groupId, { index });
}

/** Returns the id of the group the tab is now in, which is new when the old one has gone. */
async function joinGroup(tabId: number, windowId: number, group: Group): Promise<number> {
  const groups = await chrome.tabGroups.query({});
  if (groups.some((live) => live.id === group.id && live.windowId === windowId)) {
    return chrome.tabs.group({ tabIds: tabId, groupId: group.id });
  }
  // Without a window, Chrome makes the group in the current one and moves the tab there.
  const tab = await chrome.tabs.get(tabId);
  const { title, color, collapsed } = group;
  return groupTabs([tabId], { windowId: tab.windowId, title, color, collapsed });
}

export async function placeTab(tabId: number, place: Place): Promise<void> {
  const there = await chrome.tabs.query({ windowId: place.windowId });
  // Changing window comes first, so it can't undo the pin or the group.
  if (there.length > 0 && !there.some((tab) => tab.id === tabId)) {
    await chrome.tabs.move(tabId, { windowId: place.windowId, index: -1 });
  }
  await chrome.tabs.update(tabId, { pinned: place.pinned });
  const joined = place.group ? await joinGroup(tabId, place.windowId, place.group) : null;
  if (!place.group) await chrome.tabs.ungroup(tabId);
  await chrome.tabs.move(tabId, { index: place.index });
  // Tabs may have changed since the index was noted, so the move can leave the group, or join the
  // one the index is now inside.
  if (place.group && (await chrome.tabs.get(tabId)).groupId !== joined) {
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
  if (/No (tab|window|group) with id/i.test(message)) return "gone";
  if (message.includes("may be dragging")) return "dragging";
  return REFUSED_ADDRESS.test(message) ? "cannot-open" : "failed";
}

export function onTabUse(listener: (tabId: number) => void): void {
  chrome.tabs.onActivated.addListener(({ tabId }) => listener(tabId));
  chrome.tabs.onUpdated.addListener((tabId, change) => {
    if (change.audible !== undefined) listener(tabId);
  });
}

export function onTabChange(listener: (change: TabChange) => void): void {
  const changed = () => listener({});
  const moved = (tabId: number) => listener({ moved: tabId });
  // Only a restored tab has its address the moment it is created.
  chrome.tabs.onCreated.addListener((tab) =>
    listener(tab.url && tab.id !== undefined ? { restored: tab.id } : {}),
  );
  // Sound starting or stopping is one of these updates.
  chrome.tabs.onUpdated.addListener((tabId, { groupId }) =>
    groupId === undefined ? changed() : moved(tabId),
  );
  chrome.tabs.onMoved.addListener(moved);
  chrome.tabs.onActivated.addListener(changed);
  chrome.tabs.onAttached.addListener(moved);
  chrome.tabs.onDetached.addListener(changed);
  chrome.tabs.onRemoved.addListener(changed);
  chrome.tabs.onReplaced.addListener(changed);
  chrome.tabGroups.onUpdated.addListener(changed);
  chrome.tabGroups.onMoved.addListener(changed);
  chrome.tabGroups.onRemoved.addListener(changed);
}
