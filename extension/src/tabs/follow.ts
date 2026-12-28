import * as v from "valibot";
import type { LiveTab } from "../chrome/tabs";
import {
  type ClosedTab,
  ClosedTabSchema,
  type Group,
  type OpenTab,
  OpenTabSchema,
  type SavedTab,
  type SnoozedTab,
  SnoozedTabSchema,
} from "./saved-tab";

export type Seen = {
  saved: OpenTab[];
  live: LiveTab[];
  /** Newest first. */
  away: (ClosedTab | SnoozedTab)[];
  /** Ids of tabs that Chrome created with their address already filled in. */
  restored: ReadonlySet<number>;
  /** Chrome has started again since the records were saved, so its ids mean nothing. */
  newSession: boolean;
  /** Keys of tabs being closed by this run of the background code. */
  closing: ReadonlySet<string>;
  now: number;
  newKey: () => string;
  /** What the address of every page of Layby's own starts with. */
  ownPages: string;
};

const NOTHING_TO_FIND = ["", "about:blank", "chrome://newtab/", "chrome://new-tab-page/"];

type Placed = { windowId: number; index: number };
const byPlace = (a: Placed, b: Placed) => a.windowId - b.windowId || a.index - b.index;

function pairUp({ saved, live, newSession }: Seen): Map<LiveTab, OpenTab> {
  const pairs = new Map<LiveTab, OpenTab>();
  const records = new Set(saved.toSorted(byPlace));
  const tabs = live.toSorted(byPlace);

  function match(isSame: (record: OpenTab, tab: LiveTab) => boolean): void {
    for (const tab of tabs) {
      if (pairs.has(tab)) continue;
      for (const record of records) {
        if (!isSame(record, tab)) continue;
        pairs.set(tab, record);
        records.delete(record);
        break;
      }
    }
  }

  if (newSession) {
    match((record, tab) => record.url === tab.url && record.pinned === tab.pinned);
    match((record, tab) => record.url === tab.url);
  } else {
    match((record, tab) => record.tabId === tab.tabId);
    // Chrome can replace a tab's id while the tab stays where it is.
    match((record, tab) => record.url === tab.url && byPlace(record, tab) === 0);
  }
  return pairs;
}

const isReopening = (record: SavedTab) => record.state !== "open" && record.reopening !== undefined;

function asOpen(record: SavedTab, tab: LiveTab, { closing, newSession, now }: Seen): OpenTab {
  const { tabId, windowId, index, url, pinned, active, audible, group } = tab;
  const wasActive = record.state === "open" && record.active;
  const wasAudible = record.state === "open" && record.audible;
  // Sound counts as use, so a time limit starts when it stops.
  const isUsed = active !== wasActive || audible !== wasAudible;
  const latest = {
    ...record,
    state: "open" as const,
    tabId,
    windowId,
    index,
    // Chrome can give no address for a moment, and a record without one is dropped on closing.
    url: url || record.url,
    pinned,
    active,
    audible,
    group,
    title: tab.loaded && tab.title ? tab.title : record.title,
    // Not Chrome's lastAccessed, which a restart resets.
    // Across a restart Chrome chooses the front tab, so nobody arrived at it or left it.
    // Sound that was playing when Chrome quit stopped then, which counts as use.
    lastUsed: (newSession ? wasAudible : isUsed) ? now : record.lastUsed,
    backAt: !newSession && active && !wasActive ? null : record.backAt,
    pinnedBy: pinned ? record.pinnedBy : null,
    moving: record.state === "open" && record.moving,
    notBefore: record.state === "open" ? record.notBefore : null,
    leaving: record.state === "open" && closing.has(record.key) ? record.leaving : null,
  };
  // Parsing drops the fields of the state it was in.
  return record.state === "open" ? latest : v.parse(OpenTabSchema, latest);
}

const asNew = (tab: LiveTab, { now, newKey }: Seen): OpenTab =>
  v.parse(OpenTabSchema, {
    ...tab,
    key: newKey(),
    version: 1,
    state: "open",
    openedAt: now,
    lastUsed: tab.lastAccessed,
  });

function asAway(record: OpenTab, { newSession, now }: Seen): ClosedTab | SnoozedTab {
  const { leaving } = record;
  if (leaving?.to === "snoozed") {
    const { until } = leaving;
    return v.parse(SnoozedTabSchema, { ...record, state: "snoozed", snoozedAt: now, until });
  }
  const { why, closedAt } = leaving ?? {
    why: { kind: newSession ? "quit" : "person" },
    closedAt: now,
  };
  return v.parse(ClosedTabSchema, { ...record, state: "closed", why, closedAt });
}

const isSameGroup = (a: Group | null, b: Group | null) =>
  a === b ||
  (a?.id === b?.id &&
    a?.title === b?.title &&
    a?.color === b?.color &&
    a?.collapsed === b?.collapsed);

const isSame = (a: OpenTab, b: OpenTab) =>
  isSameGroup(a.group, b.group) &&
  (Object.keys(b) as (keyof OpenTab)[]).every(
    (field) => field === "group" || a[field] === b[field],
  );

/** Compares the records with the tabs Chrome has, and returns only what has to change. */
export function follow(seen: Seen): { put: SavedTab[]; remove: string[] } {
  const { saved, live, away, restored, newSession, ownPages } = seen;
  const put: SavedTab[] = [];
  const remove: string[] = [];
  // Chrome also reports no tabs while it quits.
  if (live.length === 0) return { put, remove };

  const pairs = pairUp(seen);
  const paired = new Set(pairs.values());
  const missing = new Set(saved.filter((record) => !paired.has(record)));
  // A tab can go and come back before Layby looks, so its record may still say it's open.
  const waiting = new Set<SavedTab>([...missing, ...away]);

  function takeBack(tab: LiveTab): SavedTab | undefined {
    const mayBeAny = newSession || restored.has(tab.tabId);
    for (const record of waiting) {
      if (record.url !== tab.url || !(mayBeAny || isReopening(record))) continue;
      waiting.delete(record);
      return record;
    }
  }

  const added: OpenTab[] = [];
  for (const tab of live) {
    const record = pairs.get(tab);
    if (record) {
      const latest = asOpen(record, tab, seen);
      if (!isSame(record, latest)) put.push(latest);
      continue;
    }
    const back = takeBack(tab);
    added.push(back ? asOpen(back, tab, seen) : asNew(tab, seen));
  }
  for (const record of missing) {
    if (!waiting.has(record)) continue;
    if (NOTHING_TO_FIND.includes(record.url) || record.url.startsWith(ownPages)) {
      remove.push(record.key);
    } else {
      put.push(asAway(record, seen));
    }
  }
  return { put: [...put, ...added], remove };
}
