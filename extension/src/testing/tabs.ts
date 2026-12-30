import type { Card, CardMessage } from "../chrome/card";
import { onlyOptions, refuse } from "./covered";
import { createEvent } from "./events";
import { extensionOrigin } from "./runtime";
import { matchesPattern } from "./url-pattern";
import type { Wire } from "./wire";

export type PretendTab = {
  url: string;
  title?: string;
  pinned?: boolean;
  active?: boolean;
  group?: { title: string; color?: string };
  lastAccessed?: number;
  audible?: boolean;
};

/** How a page starts, as `webNavigation` labels it. */
type How = {
  type: string;
  qualifiers?: string[];
  /** The address before a redirect. */
  asked?: string;
  /** A reload and going back add no page to the tab's history. */
  isAgain?: boolean;
};
const TYPED: How = { type: "typed", qualifiers: ["from_address_bar"] };
const LINK: How = { type: "link" };
const RELOAD: How = { type: "reload", isAgain: true };
const BOOKMARK: How = { type: "auto_bookmark" };

type Page = { url: string; title: string; type: string };

type Tab = {
  id: number;
  documentId: string;
  url: string;
  pendingUrl?: string;
  title: string;
  status: "unloaded" | "loading" | "complete";
  pinned: boolean;
  active: boolean;
  groupId: number;
  lastAccessed: number;
  audible: boolean;
  openerTabId?: number;
  visited: boolean;
  asksBeforeLeaving: boolean;
  /** Whether "Leave site?" is showing. */
  asking: boolean;
  /** Called when a tab that asks "Leave site?" finally goes. */
  asked: (() => void)[];
  history: Page[];
};
type Window = { id: number; tabs: Tab[] };
type Group = { id: number; title: string; color: string; collapsed: boolean; windowId: number };
type SavedWindow = { tabs: Tab[]; groups: Group[] };
type Closed =
  | { kind: "tab"; tab: Tab; windowId: number; index: number; group?: Group }
  | ({ kind: "window" } & SavedWindow);

type Query = {
  active?: boolean;
  currentWindow?: boolean;
  windowType?: string;
  windowId?: number;
  url?: string | string[];
};
type Creating = {
  openerTabId?: number;
  url?: string;
  active?: boolean;
  index?: number;
  windowId?: number;
  pinned?: boolean;
};
type Grouping = {
  tabIds: number | number[];
  groupId?: number;
  createProperties?: { windowId?: number };
};

const NONE = -1;
const CURRENT_WINDOW = -2;
const NEW_TAB = "chrome://newtab/";
const DRAGGING = "Tabs cannot be edited right now (user may be dragging a tab).";
const SPLITS_GROUP =
  "Tab operation is invalid as the specified input would disrupt group continuity in the tab strip.";
const INTO_GROUP = "Cannot move the group to an index that is in the middle of another group.";
const INTO_PINNED = "Cannot move the group to an index that is in the middle of pinned tabs.";
const NO_SCRIPTS =
  "JavaScript URLs are not allowed in API based extension navigations. Use chrome.scripting.executeScript instead.";
const QUITTING = "The browser is shutting down.";

type Injection = {
  target: { tabId: number; allFrames?: boolean };
  files?: string[];
  func?: () => boolean;
};

export function createTabs(
  wire: Wire,
  now: () => number,
  start: PretendTab[][],
  hasAccess: () => boolean,
) {
  const results = new WeakMap<Tab, (boolean | null | undefined)[]>();
  const hung = new WeakSet<Tab>();
  const injected = new WeakMap<Tab, CardMessage | null>();
  const cards: { tabId: number; card: Card }[] = [];
  let lastId = 1000;
  let windows: Window[] = [];
  let groups = new Map<number, Group>();
  let focused = NONE;
  let dragging = false;
  let beforeQuit: SavedWindow[] | null = null;
  const closed: Closed[] = [];

  const onCreated = createEvent<[object]>(wire);
  const onUpdated = createEvent<[number, object, object]>(wire);
  const onMoved = createEvent<[number, object]>(wire);
  const onActivated = createEvent<[object]>(wire);
  const onRemoved = createEvent<[number, object]>(wire);
  const onAttached = createEvent<[number, object]>(wire);
  const onDetached = createEvent<[number, object]>(wire);
  const onReplaced = createEvent<[number, number]>(wire);
  const onGroupUpdated = createEvent<[object]>(wire);
  const onGroupMoved = createEvent<[object]>(wire);
  const onGroupRemoved = createEvent<[object]>(wire);
  const onFocusChanged = createEvent<[number]>(wire);
  const onBeforeNavigate = createEvent<[object]>(wire);
  const onCommitted = createEvent<[object]>(wire);

  function findWindow(id: number): Window {
    const wanted = id === CURRENT_WINDOW ? focused : id;
    const found = windows.find((window) => window.id === wanted);
    if (!found) {
      throw new Error(id === CURRENT_WINDOW ? "No current window" : `No window with id: ${id}.`);
    }
    return found;
  }

  function find(id: number): { tab: Tab; window: Window; index: number } {
    for (const window of windows) {
      const index = window.tabs.findIndex((tab) => tab.id === id);
      const tab = window.tabs[index];
      if (tab) return { tab, window, index };
    }
    throw new Error(`No tab with id: ${id}.`);
  }

  function findGroup(id: number): Group {
    const group = groups.get(id);
    if (!group) throw new Error(`No group with id: ${id}.`);
    return group;
  }

  const pinnedIn = (window: Window) => window.tabs.filter((tab) => tab.pinned).length;

  function describe(tab: Tab) {
    const { window, index } = find(tab.id);
    return {
      id: tab.id,
      index,
      windowId: window.id,
      url: tab.url,
      ...(tab.pendingUrl === undefined ? {} : { pendingUrl: tab.pendingUrl }),
      title: tab.title,
      status: tab.status,
      pinned: tab.pinned,
      active: tab.active,
      highlighted: tab.active,
      selected: tab.active,
      groupId: tab.groupId,
      lastAccessed: tab.lastAccessed,
      audible: tab.audible,
      ...(tab.openerTabId === undefined ? {} : { openerTabId: tab.openerTabId }),
      autoDiscardable: true,
      discarded: tab.status === "unloaded",
      frozen: false,
      incognito: false,
      mutedInfo: { muted: false },
    };
  }

  const describeWindow = (window: Window) => ({
    id: window.id,
    type: "normal",
    state: "normal",
    focused: window.id === focused,
    alwaysOnTop: false,
    incognito: false,
  });

  const changed = (tab: Tab, change: object) => onUpdated.emit(tab.id, change, describe(tab));

  function focus(id: number): void {
    if (focused === id) return;
    focused = id;
    onFocusChanged.emit(id);
  }

  function dropEmptyGroups(): void {
    const used = new Set(windows.flatMap(({ tabs }) => tabs.map((tab) => tab.groupId)));
    for (const group of groups.values()) {
      if (used.has(group.id)) continue;
      groups.delete(group.id);
      onGroupRemoved.emit({ ...group });
    }
  }

  function setGroup(tab: Tab, groupId: number): void {
    if (tab.groupId === groupId) return;
    tab.groupId = groupId;
    changed(tab, { groupId });
    if (tab.active) showGroup(tab);
  }

  /** Chrome opens a collapsed group when its tab comes to the front. */
  function showGroup(tab: Tab): void {
    const group = groups.get(tab.groupId);
    if (!group?.collapsed) return;
    group.collapsed = false;
    onGroupUpdated.emit({ ...group });
  }

  function load(tab: Tab, how: How, url: string, title = url): void {
    const here = () => windows.some((window) => window.tabs.includes(tab));
    const page = (address: string) => ({
      tabId: tab.id,
      url: address,
      frameId: 0,
      parentFrameId: -1,
      frameType: "outermost_frame",
      documentLifecycle: "active",
      timeStamp: now(),
    });
    const arrive = () => {
      if (!here()) return;
      injected.delete(tab);
      results.delete(tab);
      hung.delete(tab);
      Object.assign(tab, { url, title, status: "loading", documentId: crypto.randomUUID() });
      delete tab.pendingUrl;
      if (!how.isAgain) tab.history.push({ url, title, type: how.type });
      onCommitted.emit({
        ...page(url),
        documentId: tab.documentId,
        transitionType: how.type,
        transitionQualifiers: how.qualifiers ?? [],
      });
      changed(tab, { status: "loading", url });
      wire.post(finish);
    };
    const finish = () => {
      if (!here()) return;
      changed(tab, { title });
      tab.status = "complete";
      changed(tab, { status: "complete" });
    };
    // Twice, because Chrome answers the call that opened the tab before the page arrives.
    wire.post(() => {
      if (here()) onBeforeNavigate.emit(page(how.asked ?? url));
      wire.post(arrive);
    });
  }

  function activate(tab: Tab): void {
    const { window } = find(tab.id);
    if (tab.active) return;
    for (const other of window.tabs) other.active = other === tab;
    tab.lastAccessed = now();
    tab.visited = true;
    onActivated.emit({ tabId: tab.id, windowId: window.id });
    showGroup(tab);
    if (tab.status === "unloaded") load(tab, RELOAD, tab.url, tab.title);
  }

  /** The nearest place Chrome allows. Pinned tabs come first, and nothing splits them. */
  function placeIn(window: Window, pinned: boolean, wanted: number): number {
    const count = pinnedIn(window);
    const [first, last] = pinned ? [0, count] : [count, window.tabs.length];
    return wanted === NONE ? last : Math.min(Math.max(wanted, first), last);
  }

  const insert = (window: Window, tab: Tab, wanted = NONE) =>
    void window.tabs.splice(placeIn(window, tab.pinned, wanted), 0, tab);

  const newTab = (url: string, title = url): Tab => ({
    id: ++lastId,
    documentId: crypto.randomUUID(),
    url,
    title,
    status: "complete",
    pinned: false,
    active: false,
    groupId: NONE,
    lastAccessed: now(),
    audible: false,
    visited: false,
    asksBeforeLeaving: false,
    asking: false,
    asked: [],
    history: [],
  });

  /** The group a tab belongs to where it now sits. A group of one goes wherever its tab does. */
  function groupHere(window: Window, tab: Tab): number {
    const index = window.tabs.indexOf(tab);
    const left = window.tabs[index - 1]?.groupId ?? NONE;
    const right = window.tabs[index + 1]?.groupId ?? NONE;
    if (left === right && left !== NONE) return left;
    const alone = !window.tabs.some((each) => each !== tab && each.groupId === tab.groupId);
    return alone || [left, right].includes(tab.groupId) ? tab.groupId : NONE;
  }

  function open(
    where: Creating & {
      title?: string;
      opener?: Tab;
      /** The tab Chrome names as opener of a link from another app, without grouping the two. */
      from?: number;
      leadsTo?: string;
      how?: How;
    },
  ): Tab {
    const window = findWindow(where.windowId ?? CURRENT_WINDOW);
    const address = where.url ?? NEW_TAB;
    if (!URL.canParse(address, extensionOrigin)) throw new Error(`Invalid url: "${address}".`);
    const { href: url, protocol } = new URL(address, extensionOrigin);
    if (protocol === "javascript:") throw new Error(NO_SCRIPTS);

    const tab = newTab("", "");
    Object.assign(tab, { pendingUrl: url, status: "loading", pinned: where.pinned ?? false });
    insert(window, tab, where.index);
    // A link's tab is in its opener's group from the start.
    tab.openerTabId = where.opener?.id ?? where.from ?? where.openerTabId;
    tab.groupId = where.opener?.groupId ?? groupHere(window, tab);
    const active = where.active ?? true;
    onCreated.emit({ ...describe(tab), active });
    if (active) activate(tab);
    const how = where.how ?? LINK;
    if (where.leadsTo === undefined) load(tab, how, url, where.title);
    else {
      const redirected = { ...how, qualifiers: ["server_redirect"], asked: url };
      load(tab, redirected, where.leadsTo);
    }
    return tab;
  }

  function remove(tab: Tab, isWindowClosing = false): void {
    const { window, index } = find(tab.id);
    const group = groups.get(tab.groupId);
    if (!isWindowClosing) {
      closed.push({ kind: "tab", tab: remembered(tab), windowId: window.id, index, group });
    }
    if (tab.pinned) {
      tab.pinned = false;
      changed(tab, { pinned: false });
    }
    setGroup(tab, NONE);
    dropEmptyGroups();

    window.tabs.splice(index, 1);
    onRemoved.emit(tab.id, { windowId: window.id, isWindowClosing });
    for (const answer of tab.asked) answer();
    if (window.tabs.length === 0) {
      windows = windows.filter((other) => other !== window);
      if (focused === window.id) focus(windows.at(-1)?.id ?? NONE);
      return;
    }
    if (tab.active && !isWindowClosing) activate(nextTo(window, index, group));
  }

  /** The tab Chrome shows when the one in front leaves `index`, preferring the right-hand side. */
  function nextTo(window: Window, index: number, left?: Group): Tab {
    const beside = [window.tabs[index], window.tabs[index - 1]];
    const sameGroup = beside.find((tab) => left && tab?.groupId === left.id);
    const nearest = [...window.tabs.slice(index), ...window.tabs.slice(0, index).reverse()];
    const open = nearest.find((tab) => !groups.get(tab.groupId)?.collapsed);
    const next = sameGroup ?? open ?? nearest[0];
    if (!next) throw new Error("A window needs a tab.");
    return next;
  }

  /** Chrome jumps to a tab that asks "Leave site?", and the call waits until the tab goes. */
  function ask(tab: Tab): Promise<void> {
    const { window } = find(tab.id);
    activate(tab);
    focus(window.id);
    tab.asking = true;
    return new Promise((resolve) => tab.asked.push(resolve));
  }

  function setPinned(tab: Tab, pinned: boolean): void {
    if (tab.pinned === pinned) return;
    const { window, index } = find(tab.id);
    tab.pinned = pinned;
    changed(tab, { pinned });
    setGroup(tab, NONE);
    window.tabs.splice(index, 1);
    insert(window, tab, pinnedIn(window));
    movedFrom(window, tab, index);
    dropEmptyGroups();
  }

  function movedFrom(window: Window, tab: Tab, fromIndex: number): void {
    const toIndex = window.tabs.indexOf(tab);
    if (toIndex !== fromIndex) onMoved.emit(tab.id, { windowId: window.id, fromIndex, toIndex });
  }

  function move(tab: Tab, to: Window, wanted: number): void {
    const { window, index } = find(tab.id);
    if (window !== to) {
      const place = placeIn(to, false, wanted);
      const group = to.tabs[place]?.groupId ?? NONE;
      if (group !== NONE && to.tabs[place - 1]?.groupId === group) throw new Error(SPLITS_GROUP);
      transfer(tab, to, wanted);
      return;
    }
    window.tabs.splice(index, 1);
    insert(window, tab, wanted);
    if (window.tabs.indexOf(tab) === index) return;
    setGroup(tab, groupHere(window, tab));
    movedFrom(window, tab, index);
    dropEmptyGroups();
  }

  function transfer(tab: Tab, to: Window, wanted: number): void {
    const { window, index } = find(tab.id);
    const wasActive = tab.active;
    const left = groups.get(tab.groupId);
    setGroup(tab, NONE);
    dropEmptyGroups();
    if (tab.pinned) {
      tab.pinned = false;
      changed(tab, { pinned: false });
    }
    window.tabs.splice(index, 1);
    onDetached.emit(tab.id, { oldWindowId: window.id, oldPosition: index });
    tab.active = false;
    if (wasActive && window.tabs.length > 0) activate(nextTo(window, index, left));
    insert(to, tab, wanted);
    onAttached.emit(tab.id, { newWindowId: to.id, newPosition: to.tabs.indexOf(tab) });
    if (window.tabs.length > 0) return;
    windows = windows.filter((other) => other !== window);
    if (focused === window.id) focus(to.id);
  }

  function group({ tabIds, groupId, createProperties }: Grouping): number {
    const tabs = [tabIds].flat().map((id) => find(id).tab);
    const existing = groupId === undefined ? undefined : findGroup(groupId);
    const window = findWindow(existing?.windowId ?? createProperties?.windowId ?? CURRENT_WINDOW);
    const target: Group = existing ?? {
      id: ++lastId,
      title: "",
      color: "blue",
      collapsed: false,
      windowId: window.id,
    };
    for (const tab of tabs) {
      if (!window.tabs.includes(tab)) transfer(tab, window, NONE);
    }
    for (const tab of tabs.filter((each) => each.pinned)) {
      tab.pinned = false;
      changed(tab, { pinned: false });
    }
    groups.set(target.id, target);
    join(window, tabs, target.id);
    dropEmptyGroups();
    if (!existing) onGroupUpdated.emit({ ...target });
    return target.id;
  }

  /** Puts tabs beside the group's own, each on the side it came from, or starts a new group. */
  function join(window: Window, wanted: Tab[], groupId: number): void {
    const before = [...window.tabs];
    const own = before.filter((tab) => tab.groupId === groupId);
    const joining = before.filter((tab) => wanted.includes(tab) && tab.groupId !== groupId);
    const [first, firstOwn] = [joining[0], own[0]];
    if (!first) return;

    const start = before.indexOf(firstOwn ?? first);
    // A new group goes past the rest of the group its first tab is leaving.
    const end = firstOwn
      ? start
      : before.findIndex(
          (tab, index) =>
            index > start && !tab.pinned && (tab.groupId === NONE || tab.groupId !== first.groupId),
        );
    const isLeft = (tab: Tab) => before.indexOf(tab) < (end === -1 ? before.length : end);
    const others = before.filter((tab) => !joining.includes(tab) && !own.includes(tab));
    const moving = [...joining.filter(isLeft), ...own, ...joining.filter((tab) => !isLeft(tab))];

    for (const tab of joining) setGroup(tab, groupId);
    window.tabs = [...others.filter(isLeft), ...moving, ...others.filter((tab) => !isLeft(tab))];
    for (const tab of joining) movedFrom(window, tab, before.indexOf(tab));
  }

  /** The tab leaves by the end of the group it's nearer to. */
  function ungroup(tab: Tab): void {
    if (tab.groupId === NONE) return;
    const { window, index } = find(tab.id);
    const own = window.tabs.filter((other) => other.groupId === tab.groupId);
    const place = own.indexOf(tab);
    const start = index - place;
    setGroup(tab, NONE);
    window.tabs.splice(index, 1);
    window.tabs.splice(place < Math.floor(own.length / 2) ? start : start + own.length - 1, 0, tab);
    movedFrom(window, tab, index);
    dropEmptyGroups();
  }

  function updateGroup(id: number, change: Partial<Group>): Group {
    const found = findGroup(id);
    const given = Object.entries(change).filter(([, value]) => value !== undefined);
    Object.assign(found, Object.fromEntries(given));
    onGroupUpdated.emit({ ...found });
    return { ...found };
  }

  /** `wanted` is where the group's first tab ends up. */
  function moveGroup(id: number, wanted: number): Group {
    const group = findGroup(id);
    const window = findWindow(group.windowId);
    const own = window.tabs.filter((tab) => tab.groupId === id);
    const others = window.tabs.filter((tab) => tab.groupId !== id);
    const start = wanted === NONE ? others.length : Math.min(wanted, others.length);
    if (others[start]?.pinned) throw new Error(INTO_PINNED);
    const left = others[start - 1]?.groupId ?? NONE;
    if (left !== NONE && others[start]?.groupId === left) throw new Error(INTO_GROUP);
    const from = window.tabs.findIndex((tab) => tab.groupId === id);
    if (start === from) return { ...group };
    // The end that leads goes first, so the group is never split by more than one tab.
    for (const tab of start > from ? own.toReversed() : own) {
      const index = window.tabs.indexOf(tab);
      window.tabs.splice(index, 1);
      window.tabs.splice(start + own.indexOf(tab), 0, tab);
      movedFrom(window, tab, index);
    }
    onGroupMoved.emit({ ...group });
    return { ...group };
  }

  function discard(tab: Tab) {
    if (tab.status === "unloaded") throw new Error(`Cannot discard tab with id: ${tab.id}.`);
    const before = tab.id;
    injected.delete(tab);
    results.delete(tab);
    hung.delete(tab);
    // What was typed in the page is lost, so it no longer asks.
    Object.assign(tab, { id: ++lastId, status: "unloaded", asksBeforeLeaving: false });
    onReplaced.emit(tab.id, before);
    // Chromium 161 unloads the tab in front too.
    if (tab.active) onActivated.emit({ tabId: tab.id, windowId: find(tab.id).window.id });
    changed(tab, { discarded: true, status: "unloaded" });
    return describe(tab);
  }

  function changeFragment(tab: Tab, url: string): boolean {
    if (!url.includes("#") || url.split("#")[0] !== tab.url.split("#")[0]) return false;
    tab.url = url;
    changed(tab, { url });
    return true;
  }

  function goTo(tab: Tab, address: string): void {
    const { href } = new URL(address, extensionOrigin);
    if (changeFragment(tab, href)) return;
    tab.pendingUrl = href;
    load(tab, LINK, href);
  }

  function setSound(tab: Tab, on: boolean): void {
    if (tab.audible === on) return;
    tab.audible = on;
    changed(tab, { audible: on });
  }

  function groupNamed(title: string): Group {
    const found = [...groups.values()].find((each) => each.title === title);
    if (!found) throw new Error(`No group is called "${title}".`);
    return found;
  }

  /** A tab as Chrome remembers it. What was typed in the page is lost, so it no longer asks. */
  const remembered = (tab: Tab): Tab => ({
    ...tab,
    url: tab.pendingUrl ?? tab.url,
    pendingUrl: undefined,
    asksBeforeLeaving: false,
    asking: false,
    asked: [],
    audible: false,
    openerTabId: undefined,
    history: [...tab.history],
  });

  const savedWindows = (): SavedWindow[] =>
    windows.map((window) => ({
      tabs: window.tabs.map(remembered),
      groups: [...groups.values()]
        .filter((each) => each.windowId === window.id)
        .map((each) => ({ ...each })),
    }));

  /** Opens a window as it was saved, with new ids. */
  function restoreWindow(saved: SavedWindow): Window {
    const window: Window = { id: ++lastId, tabs: [] };
    const ids = new Map<number, number>();
    for (const group of saved.groups) {
      ids.set(group.id, ++lastId);
      groups.set(lastId, { ...group, id: lastId, windowId: window.id });
    }
    window.tabs = saved.tabs.map((tab) => ({
      ...tab,
      id: ++lastId,
      groupId: ids.get(tab.groupId) ?? NONE,
      lastAccessed: tab.visited ? tab.lastAccessed : now(),
      status: tab.active ? "complete" : "unloaded",
    }));
    windows.push(window);
    return window;
  }

  function reopenLast(): number {
    const last = closed.pop();
    if (!last) throw new Error("Nothing has been closed.");
    if (last.kind === "window") {
      const window = restoreWindow(last);
      for (const tab of window.tabs) onCreated.emit(describe(tab));
      return arriveAt(window);
    }
    const { tab: saved, windowId, index, group: savedGroup } = last;
    let window = windows.find((each) => each.id === windowId);
    if (!window) {
      window = restoreWindow({ tabs: [{ ...saved, active: true }], groups: [] });
      for (const tab of window.tabs) onCreated.emit(describe(tab));
      return arriveAt(window);
    }
    const tab: Tab = { ...saved, id: ++lastId, active: false, groupId: NONE, status: "loading" };
    tab.pendingUrl = tab.url;
    insert(window, tab, index);
    if (savedGroup) {
      if (!groups.has(savedGroup.id)) groups.set(savedGroup.id, { ...savedGroup, windowId });
      tab.groupId = savedGroup.id;
    }
    const fits = groupHere(window, tab) === tab.groupId;
    if (!fits) tab.groupId = NONE;
    onCreated.emit(describe(tab));
    if (!fits && savedGroup) join(window, [tab], savedGroup.id);
    else if (!fits) setGroup(tab, groupHere(window, tab));
    activate(tab);
    focus(window.id);
    load(tab, RELOAD, tab.url, tab.title);
    return tab.id;
  }

  function arriveAt(window: Window): number {
    const active = window.tabs.find((tab) => tab.active) ?? window.tabs[0];
    if (!active) throw new Error("A window needs a tab.");
    active.active = true;
    onActivated.emit({ tabId: active.id, windowId: window.id });
    focus(window.id);
    load(active, RELOAD, active.url, active.title);
    return active.id;
  }

  function openAtStart(tabs: PretendTab[]): void {
    const window: Window = { id: ++lastId, tabs: [] };
    const named = new Map<string, number>();
    const front = tabs.findIndex((tab) => tab.active);
    tabs.forEach((wanted, place) => {
      const tab = newTab(wanted.url, wanted.title);
      tab.pinned = wanted.pinned ?? false;
      tab.active = place === Math.max(front, 0);
      tab.visited = tab.active;
      tab.lastAccessed = wanted.lastAccessed ?? now();
      tab.audible = wanted.audible ?? false;
      tab.history = [{ url: tab.url, title: tab.title, type: TYPED.type }];
      insert(window, tab);
      if (!wanted.group || tab.pinned) return;
      const { title, color = "grey" } = wanted.group;
      const groupId = named.get(title) ?? ++lastId;
      named.set(title, groupId);
      groups.set(groupId, { id: groupId, title, color, collapsed: false, windowId: window.id });
      tab.groupId = groupId;
      const before = window.tabs.findLastIndex((each) => each !== tab && each.groupId === groupId);
      if (before === -1) return;
      window.tabs.pop();
      window.tabs.splice(before + 1, 0, tab);
    });
    windows.push(window);
  }

  function addWindow(): Window {
    const window: Window = { id: ++lastId, tabs: [] };
    windows.push(window);
    return window;
  }

  function createWindow({ url, focused: isFocused = true }: { url?: string; focused?: boolean }) {
    const window = addWindow();
    try {
      const tab = open({ url, windowId: window.id });
      if (isFocused || focused === NONE) focus(window.id);
      return { ...describeWindow(window), tabs: [describe(tab)] };
    } catch (error) {
      windows = windows.filter((other) => other !== window);
      throw error;
    }
  }

  for (const tabs of start) openAtStart(tabs);
  focused = windows[0]?.id ?? NONE;

  function reading<T>(name: string, work: () => T): Promise<T> {
    return wire.request(name, () => {
      if (beforeQuit) throw new Error(QUITTING);
      return work();
    });
  }

  function editing<T>(name: string, work: () => T | Promise<T>): Promise<T> {
    return wire.request(name, () => {
      if (beforeQuit) throw new Error(QUITTING);
      if (dragging) throw new Error(DRAGGING);
      return work();
    });
  }

  function query(wanted: Query) {
    const patterns = wanted.url === undefined ? undefined : [wanted.url].flat();
    const windowId = wanted.windowId === CURRENT_WINDOW ? focused : wanted.windowId;
    return windows
      .filter((window) => windowId === undefined || window.id === windowId)
      .filter(
        (window) =>
          wanted.currentWindow === undefined || (window.id === focused) === wanted.currentWindow,
      )
      .filter(() => wanted.windowType === undefined || wanted.windowType === "normal")
      .flatMap((window) => window.tabs)
      .filter((tab) => wanted.active === undefined || tab.active === wanted.active)
      .filter(
        (tab) => patterns?.some((each) => matchesPattern(each, tab.pendingUrl ?? tab.url)) ?? true,
      )
      .map(describe);
  }

  async function removeAll(ids: number[]): Promise<void> {
    await Promise.all(waits(ids));
  }

  function waits(ids: number[]): Promise<void>[] {
    const waiting: Promise<void>[] = [];
    for (const id of ids) {
      const { tab } = find(id);
      // A second call closes a tab that is still asking.
      if (tab.asksBeforeLeaving && !tab.asking) waiting.push(ask(tab));
      else remove(tab);
    }
    return waiting;
  }

  return {
    url: (id: number) => find(id).tab.url,
    frames: (id: number, values: (boolean | null | undefined)[] | "hung") => {
      const { tab } = find(id);
      if (values === "hung") hung.add(tab);
      else results.set(tab, [...values]);
    },
    cards: () => structuredClone(cards),
    cardOn: (id: number) => structuredClone(injected.get(find(id).tab)?.card ?? undefined),
    scriptingApi: {
      executeScript(injection: Injection) {
        onlyOptions("chrome.scripting.executeScript", injection, ["target", "files", "func"]);
        const { target, files, func } = injection;
        onlyOptions("target", target, ["tabId", "allFrames"]);
        return reading("scripting.executeScript", () => {
          const { tab } = find(target.tabId);
          if (tab.url.startsWith("chrome://")) throw new Error("Cannot access a chrome:// URL");
          if (!hasAccess() || !/^https?:\/\//.test(tab.url) || tab.status === "unloaded") {
            throw new Error("Cannot access this page.");
          }
          if (files?.length === 1 && files[0] === "card.js" && !func && !target.allFrames) {
            if (!injected.has(tab)) injected.set(tab, null);
            return [{ frameId: 0 }];
          }
          if (files || typeof func !== "function" || !target.allFrames)
            refuse("this script injection");
          if (hung.has(tab)) return new Promise<never>(() => {});
          return (results.get(tab) ?? [false]).flatMap((result, frameId) =>
            result === null ? [] : [{ frameId, result }],
          );
        });
      },
    },
    tabsApi: {
      sendMessage: (tabId: number, message: CardMessage) =>
        reading("tabs.sendMessage", () => {
          const { tab } = find(tabId);
          if (!injected.has(tab)) {
            throw new Error("Could not establish connection. Receiving end does not exist.");
          }
          const { id, card } = structuredClone(message);
          if (card) {
            cards.push({ tabId, card });
            injected.set(tab, { id, card });
          } else if (injected.get(tab)?.id === id) injected.set(tab, null);
        }),
      TAB_ID_NONE: NONE,
      TAB_INDEX_NONE: NONE,
      query(wanted: Query) {
        const known = ["active", "currentWindow", "windowType", "windowId", "url"];
        onlyOptions("chrome.tabs.query", wanted, known);
        return reading("tabs.query", () => query(wanted));
      },
      get: (id: number) => reading("tabs.get", () => describe(find(id).tab)),
      reload: (id: number) =>
        reading("tabs.reload", () => {
          const { tab } = find(id);
          load(tab, RELOAD, tab.url, tab.title);
        }),
      create(where: Creating) {
        const known = ["url", "active", "index", "windowId", "pinned", "openerTabId"];
        onlyOptions("chrome.tabs.create", where, known);
        return editing("tabs.create", () => describe(open(where)));
      },
      remove: (ids: number | number[]) => editing("tabs.remove", () => removeAll([ids].flat())),
      discard: (id: number) => editing("tabs.discard", () => discard(find(id).tab)),
      update(id: number, change: { pinned?: boolean; active?: boolean; url?: string }) {
        onlyOptions("chrome.tabs.update", change, ["pinned", "active", "url"]);
        return editing("tabs.update", () => {
          const { tab } = find(id);
          if (change.active) activate(tab);
          if (change.pinned !== undefined) setPinned(tab, change.pinned);
          if (change.url !== undefined) goTo(tab, change.url);
          return describe(tab);
        });
      },
      move(ids: number | number[], to: { index: number; windowId?: number }) {
        onlyOptions("chrome.tabs.move", to, ["index", "windowId"]);
        return editing("tabs.move", () => {
          const window = to.windowId === undefined ? undefined : findWindow(to.windowId);
          let index = to.index;
          const moved = [ids].flat().map((id) => {
            const found = find(id);
            move(found.tab, window ?? found.window, index);
            index = find(id).index + 1;
            return describe(found.tab);
          });
          return moved.length === 1 ? moved[0] : moved;
        });
      },
      group(wanted: Grouping) {
        onlyOptions("chrome.tabs.group", wanted, ["tabIds", "groupId", "createProperties"]);
        return editing("tabs.group", () => group(wanted));
      },
      ungroup: (ids: number | number[]) =>
        editing("tabs.ungroup", () => {
          for (const id of [ids].flat()) ungroup(find(id).tab);
        }),
      onCreated: onCreated.api,
      onUpdated: onUpdated.api,
      onMoved: onMoved.api,
      onActivated: onActivated.api,
      onRemoved: onRemoved.api,
      onAttached: onAttached.api,
      onDetached: onDetached.api,
      onReplaced: onReplaced.api,
    },
    groupsApi: {
      TAB_GROUP_ID_NONE: NONE,
      query(wanted: Partial<Group>) {
        const known = ["title", "color", "collapsed", "windowId"] as const;
        onlyOptions("chrome.tabGroups.query", wanted, [...known]);
        return reading("tabGroups.query", () =>
          [...groups.values()]
            .filter((each) =>
              known.every((name) => wanted[name] === undefined || each[name] === wanted[name]),
            )
            .map((each) => ({ ...each })),
        );
      },
      get: (id: number) => reading("tabGroups.get", () => ({ ...findGroup(id) })),
      update(id: number, change: { title?: string; color?: string; collapsed?: boolean }) {
        onlyOptions("chrome.tabGroups.update", change, ["title", "color", "collapsed"]);
        return editing("tabGroups.update", () => updateGroup(id, change));
      },
      move(id: number, to: { index: number }) {
        onlyOptions("chrome.tabGroups.move", to, ["index"]);
        return editing("tabGroups.move", () => moveGroup(id, to.index));
      },
      onMoved: onGroupMoved.api,
      onUpdated: onGroupUpdated.api,
      onRemoved: onGroupRemoved.api,
    },
    windowsApi: {
      WINDOW_ID_NONE: NONE,
      WINDOW_ID_CURRENT: CURRENT_WINDOW,
      getCurrent: () =>
        reading("windows.getCurrent", () => describeWindow(findWindow(CURRENT_WINDOW))),
      getAll(wanted: { windowTypes?: string[] } = {}) {
        onlyOptions("chrome.windows.getAll", wanted, ["windowTypes"]);
        return reading("windows.getAll", () =>
          (wanted.windowTypes?.includes("normal") ?? true) ? windows.map(describeWindow) : [],
        );
      },
      getLastFocused(wanted: { windowTypes?: string[] } = {}) {
        onlyOptions("chrome.windows.getLastFocused", wanted, ["windowTypes"]);
        return reading("windows.getLastFocused", () => {
          const window = windows.find((each) => each.id === focused);
          if (!window) throw new Error("No last-focused window");
          return describeWindow(window);
        });
      },
      create(wanted: { url?: string; focused?: boolean } = {}) {
        onlyOptions("chrome.windows.create", wanted, ["url", "focused"]);
        return editing("windows.create", () => createWindow(wanted));
      },
      update(id: number, change: { focused?: boolean }) {
        onlyOptions("chrome.windows.update", change, ["focused"]);
        return reading("windows.update", () => {
          const window = findWindow(id);
          if (change.focused) focus(window.id);
          return describeWindow(window);
        });
      },
      onFocusChanged: onFocusChanged.api,
    },

    navigationApi: {
      getAllFrames(details: { tabId: number }) {
        onlyOptions("webNavigation.getAllFrames", details, ["tabId"]);
        return reading("webNavigation.getAllFrames", () => {
          const { tab } = find(details.tabId);
          return (results.get(tab) ?? [false]).map((_, frameId) => ({
            frameId,
            url: tab.url,
            documentId: frameId === 0 ? tab.documentId : `${tab.documentId}:${frameId}`,
            documentLifecycle: "active",
          }));
        });
      },
      onBeforeNavigate: onBeforeNavigate.api,
      onCommitted: onCommitted.api,
    },
    drag: (on: boolean) => void (dragging = on),
    asksBeforeLeaving: (id: number) => void (find(id).tab.asksBeforeLeaving = true),
    answerLeaving(id: number, leave: boolean): void {
      const { tab } = find(id);
      if (!tab.asking) throw new Error(`Tab ${id} isn't asking "Leave site?".`);
      tab.asking = false;
      if (leave) remove(tab);
    },
    list: () =>
      windows.flatMap((window) =>
        window.tabs.map((tab) => ({
          tabId: tab.id,
          windowId: window.id,
          url: tab.pendingUrl ?? tab.url,
          pinned: tab.pinned,
          active: tab.active,
          group: groups.get(tab.groupId)?.title ?? null,
        })),
      ),

    quit(): void {
      beforeQuit ??= savedWindows();
      for (const tab of windows.flatMap((window) => window.tabs)) {
        setGroup(tab, NONE);
        if (!tab.pinned) continue;
        tab.pinned = false;
        changed(tab, { pinned: false });
      }
      dropEmptyGroups();
    },
    restart(restore: boolean): void {
      const crashed = !beforeQuit;
      const saved = beforeQuit ?? savedWindows();
      beforeQuit = null;
      dragging = false;
      windows = [];
      groups = new Map();
      if (restore) {
        for (const window of saved) restoreWindow(window);
      } else {
        // Real Chrome loses even the pinned tabs when it crashes.
        const pinned = crashed ? [] : saved.flatMap(({ tabs }) => tabs.filter((tab) => tab.pinned));
        const tabs = pinned.map((tab) => ({ ...tab, active: false }));
        restoreWindow({ tabs: [...tabs, { ...newTab(NEW_TAB), active: true }], groups: [] });
      }
      focused = windows.at(-1)?.id ?? NONE;
    },

    person: {
      open: (url: string, how: { windowId?: number; active?: boolean } = {}) =>
        open({ url, ...how, how: TYPED }).id,
      fromApp(
        url: string,
        how: { leadsTo?: string; windowId?: number; title?: string } = {},
      ): number {
        const windowId = how.windowId ?? (focused === NONE ? addWindow().id : focused);
        const front = findWindow(windowId).tabs.find((tab) => tab.active);
        const tab = open({
          url,
          windowId,
          from: front?.id,
          title: how.title,
          leadsTo: how.leadsTo,
          how: { type: "start_page" },
        });
        focus(windowId);
        return tab.id;
      },
      back(id: number): void {
        const { tab } = find(id);
        const earlier = tab.history.at(-2);
        if (!earlier) throw new Error(`Tab ${id} has no page to go back to.`);
        tab.history.pop();
        const how = { type: earlier.type, qualifiers: ["forward_back"], isAgain: true };
        tab.pendingUrl = earlier.url;
        load(tab, how, earlier.url, earlier.title);
      },
      openWindow(urls: string[]): number {
        const window: Window = { id: ++lastId, tabs: [] };
        windows.push(window);
        urls.forEach((url, place) =>
          open({ url, windowId: window.id, active: place === 0, how: TYPED }),
        );
        focus(window.id);
        return window.id;
      },
      go(id: number): void {
        const { tab, window } = find(id);
        activate(tab);
        focus(window.id);
      },
      navigate(id: number, url: string, title?: string) {
        const { tab } = find(id);
        if (!changeFragment(tab, url)) load(tab, TYPED, url, title);
      },
      rewrite(id: number, url: string): void {
        const { tab } = find(id);
        tab.url = url;
        changed(tab, { url });
      },
      bookmark: (id: number, url: string) => load(find(id).tab, BOOKMARK, url),
      move(id: number, index: number): void {
        const { tab, window } = find(id);
        move(tab, window, index);
      },
      close(id: number): void {
        const { tab } = find(id);
        if (tab.asksBeforeLeaving) void ask(tab);
        else remove(tab);
      },
      closeWindow(id: number): void {
        const window = findWindow(id);
        if (window.tabs.some((tab) => tab.asksBeforeLeaving)) {
          throw new Error("Close a tab that asks before leaving on its own, not with its window.");
        }
        const here = savedWindows()[windows.indexOf(window)];
        if (here) closed.push({ kind: "window", ...here });
        for (const tab of [...window.tabs]) remove(tab, true);
      },
      reopenLast,
      link(fromId: number, url: string): number {
        const { tab: opener, window, index } = find(fromId);
        return open({ url, windowId: window.id, index: index + 1, active: false, opener }).id;
      },
      group(tabIds: number[], title: string): void {
        const [first] = tabIds;
        if (first === undefined) throw new Error("A group needs a tab.");
        const windowId = find(first).window.id;
        const same = [...groups.values()].find(
          (each) => each.title === title && each.windowId === windowId,
        );
        if (same) group({ tabIds, groupId: same.id });
        else updateGroup(group({ tabIds, createProperties: { windowId } }), { title });
      },
      ungroup: (id: number) => ungroup(find(id).tab),
      moveGroup: (title: string, index: number) => void moveGroup(groupNamed(title).id, index),
      renameGroup: (title: string, to: string) =>
        void updateGroup(groupNamed(title).id, { title: to }),
      openGroup: (title: string, isOpen: boolean) =>
        void updateGroup(groupNamed(title).id, { collapsed: !isOpen }),
      pin: (id: number, pinned: boolean) => setPinned(find(id).tab, pinned),
      sound: (id: number, on: boolean) => setSound(find(id).tab, on),
    },
  };
}
