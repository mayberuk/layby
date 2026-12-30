import * as v from "valibot";
import type { LiveTab } from "../chrome/tabs";
import { dormantGroups, looksDormant } from "./arrange";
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
  /** Ids of tabs that Chrome said had moved, or had changed group. */
  moved: ReadonlySet<number>;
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

// A restored window has new ids, but Chrome keeps the tabs in the same places and groups.
const matchesRestoredPlace = (record: SavedTab, tab: LiveTab) =>
  record.windowId !== tab.windowId &&
  record.index === tab.index &&
  record.pinned === tab.pinned &&
  record.group?.title === tab.group?.title &&
  record.group?.color === tab.group?.color;

function pairUp({ saved, live, restored, newSession }: Seen): Map<LiveTab, OpenTab> {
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
    // Chrome can replace a tab's id while the tab stays where it is. One that was closed and
    // reopened there has a new id too, but it has come back, which counts as use.
    match(
      (record, tab) =>
        !restored.has(tab.tabId) && record.url === tab.url && byPlace(record, tab) === 0,
    );
  }
  return pairs;
}

const isReopening = (record: SavedTab) => record.state !== "open" && record.reopening !== undefined;

/** A group is only Layby's while it has the name Layby gave it, so one the person renames is theirs. */
function putInOf(record: SavedTab, { group }: LiveTab, newSession: boolean): string | undefined {
  const { putIn } = record;
  if (!putIn || !group || looksDormant(group)) return undefined;
  const { group: before, moving } = record.state === "open" ? record : { group, moving: false };
  if (before?.id !== group.id && !moving && !newSession) return undefined;
  // Chrome makes a group before it's given a name, and a stop or a drag can come between the two.
  if (group.title === "" && (moving || before?.title === "")) return putIn;
  // It has its old name when the change that `putIn` was saved for didn't happen.
  const isUnchanged = record.state === "open" && group.title === before?.title;
  return isUnchanged || group.title === putIn ? group.title : undefined;
}

/** The Dormant group a tab is still in since Layby put it there. */
function parkedInOf(
  record: SavedTab,
  tab: LiveTab,
  isBack: boolean,
  seen: Seen,
): number | undefined {
  const { parkedIn } = record;
  const { group } = tab;
  if (parkedIn === undefined || !group) return undefined;
  // Chrome makes a group before it's given a name, and a stop can come between the two.
  const isUnnamed = group.title === "" && !record.dormant;
  if (!looksDormant(group) && !isUnnamed) return undefined;
  const isMoving = record.state === "open" && record.moving;
  const isLike = isMoving || group.title === record.group?.title;
  let isSame = group.id === parkedIn;
  // Chrome gives the groups it restores other ids, so their names have to do.
  if (seen.newSession) isSame = isLike;
  else if (record.state !== "open") isSame ||= isLike;
  else if (isBack && seen.restored.has(tab.tabId) && matchesRestoredPlace(record, tab))
    isSame = true;
  else if (parkedIn === "new") {
    // One that was there before is the person's, unless the tab never left it.
    const isKnown = seen.saved.some((tab) => tab.group?.id === group.id);
    isSame = isMoving && (!isKnown || group.id === record.group?.id);
  }
  return isSame ? group.id : undefined;
}

/** Chrome offers to restore pages just after it starts, and a restart isn't use. */
const RESTORING = 2 * 60_000;

function lastUsedOf(record: SavedTab, tab: LiveTab, isBack: boolean, seen: Seen): number {
  const { newSession, now } = seen;
  const { lastUsed } = record;
  if (record.state !== "open") {
    const awaySince = record.state === "closed" ? record.closedAt : record.snoozedAt;
    return newSession && now - awaySince <= RESTORING ? lastUsed : now;
  }
  const { active, audible } = record;
  // Chrome chooses what is in front after a restart, so nobody arrived there.
  const isUsed = newSession
    ? audible || (active && !tab.active)
    : isBack || active !== tab.active || audible !== tab.audible;
  return isUsed ? now : lastUsed;
}

function asOpen(record: SavedTab, tab: LiveTab, isBack: boolean, seen: Seen): OpenTab {
  const { closing, newSession } = seen;
  const { tabId, windowId, index, url, pinned, active, audible, group } = tab;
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
    lastUsed: lastUsedOf(record, tab, isBack, seen),
    backAt: active ? null : record.backAt,
    pinnedBy: pinned ? record.pinnedBy : null,
    moving: false,
    notBefore: record.state === "open" ? record.notBefore : null,
    leaving: record.state === "open" && closing.has(record.key) ? record.leaving : null,
  };
  const putIn = putInOf(record, tab, newSession);
  if (latest.putIn !== putIn) latest.putIn = putIn;
  const parkedIn = parkedInOf(record, tab, isBack, seen);
  if (latest.parkedIn !== parkedIn) latest.parkedIn = parkedIn;
  // Parsing drops the fields of the state it was in.
  const opened: OpenTab = record.state === "open" ? latest : v.parse(OpenTabSchema, latest);
  // A tab that went and came back was restored, so the click it was waiting on is over.
  if ((isBack || newSession) && (opened.arrival || opened.sending)) {
    opened.arrival = undefined;
    opened.sending = undefined;
  }
  return opened;
}

function asNew(
  tab: LiveTab,
  opener: OpenTab | undefined,
  isDormant: boolean,
  { now, newKey }: Seen,
): OpenTab {
  const { group } = tab;
  // Chrome puts a link in the group of the tab it was opened from.
  const isLink = opener !== undefined && opener.group?.id === group?.id;
  const isPutThere = group !== null && !isLink;
  return v.parse(OpenTabSchema, {
    ...tab,
    key: newKey(),
    version: 1,
    state: "open",
    openedAt: now,
    lastUsed: now,
    dormant: isPutThere && isDormant,
    movedByHand: isPutThere && !isDormant,
    ...(isLink && opener.putIn ? { putIn: opener.putIn, linked: true } : {}),
  });
}

type Marks = Pick<OpenTab, "movedByHand" | "dormant">;

/** Tells the person's moves from Layby's own, for tabs known since before they moved. */
function readMoves(
  pairs: Map<LiveTab, OpenTab>,
  moved: ReadonlySet<number>,
  isDormant: (group: Group | null) => boolean,
) {
  const stayed = Map.groupBy(
    [...pairs].filter(([tab, record]) => tab.group && tab.group.id === record.group?.id),
    ([tab]) => tab.group?.id,
  );
  // By key, because a neighbour that opens or closes shifts every index after it.
  const reordered = new Set<LiveTab>();
  const draggedGroups: number[] = [];
  for (const [groupId, members] of stayed) {
    const before = members.toSorted(([, a], [, b]) => byPlace(a, b));
    const after = members.toSorted(([a], [b]) => byPlace(a, b));
    const changed = after.filter(([, record], place) => record !== before[place]?.[1]);
    for (const [tab] of changed) reordered.add(tab);
    // Chrome's event for a move already recorded can still be waiting, so the place must differ too.
    const isMoved = members.some(
      ([tab, record]) => moved.has(tab.tabId) && !record.moving && byPlace(tab, record) !== 0,
    );
    if (groupId !== undefined && isMoved && changed.length === 0) draggedGroups.push(groupId);
  }

  function marksFor(tab: LiveTab, record: OpenTab): Marks {
    const { group } = tab;
    const isGroupChanged = group?.id !== record.group?.id;
    const isIn = isDormant(group);
    const wasIn = record.group !== null && looksDormant(record.group);
    const dormant = isGroupChanged && (isIn || wasIn) ? isIn : record.dormant;
    const isPinned = tab.pinned && !record.pinned;
    const isUnpinned = !tab.pinned && record.pinned;
    // A tab still in its group changed window with all of it.
    const isTakenAway = tab.windowId !== record.windowId && !group;
    // Pinning takes a tab out of its group and to the front by itself.
    const isPutElsewhere =
      !isPinned && (isGroupChanged || (moved.has(tab.tabId) && (!group || reordered.has(tab))));
    const isRenamed = !!record.putIn && group !== null && !putInOf(record, tab, false);
    const isByHand =
      !isIn && (isRenamed || (!record.moving && (isUnpinned || isTakenAway || isPutElsewhere)));
    return { dormant, movedByHand: record.movedByHand || isByHand };
  }

  return { marksFor, draggedGroups };
}

function asAway(record: OpenTab, { newSession, now }: Seen): ClosedTab | SnoozedTab {
  const { leaving } = record;
  const lastUsed = record.active || record.audible ? now : record.lastUsed;
  if (leaving?.to === "snoozed") {
    const { until } = leaving;
    const snoozed = { ...record, lastUsed, state: "snoozed", snoozedAt: now, until };
    return v.parse(SnoozedTabSchema, snoozed);
  }
  const { why, closedAt } = leaving ?? {
    why: { kind: newSession ? "quit" : "person" },
    closedAt: now,
  };
  return v.parse(ClosedTabSchema, { ...record, lastUsed, state: "closed", why, closedAt });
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

/**
 * Compares the records with the tabs Chrome has, and returns only what has to change.
 * `draggedGroups` has Chrome's ids of groups the person dragged whole.
 */
export function follow(seen: Seen): {
  put: SavedTab[];
  remove: string[];
  draggedGroups: number[];
} {
  const { saved, live, away, restored, moved, newSession, ownPages } = seen;
  const put: SavedTab[] = [];
  const remove: string[] = [];
  // Chrome also reports no tabs while it quits.
  if (live.length === 0) return { put, remove, draggedGroups: [] };

  const pairs = pairUp(seen);
  const latestById = new Map<number, OpenTab>();
  for (const [tab, record] of pairs) latestById.set(tab.tabId, asOpen(record, tab, false, seen));
  const dormant = dormantGroups([...latestById.values()]);
  const isDormant = (group: Group | null) => group !== null && dormant.has(group.id);
  // Chrome's ids mean nothing across a restart, and it puts tabs back by itself.
  const moves = newSession ? null : readMoves(pairs, moved, isDormant);
  const paired = new Set(pairs.values());
  const missing = new Set(saved.filter((record) => !paired.has(record)));
  // A tab can go and come back before Layby looks, so its record may still say it's open.
  const waiting = new Set<SavedTab>([...missing, ...away]);

  function takeBack(tab: LiveTab): SavedTab | undefined {
    const wasRestored = restored.has(tab.tabId);
    const mayBeAny = newSession || wasRestored;
    let first: SavedTab | undefined;
    for (const record of waiting) {
      if (record.url !== tab.url || !(mayBeAny || isReopening(record))) continue;
      first ??= record;
      if (!wasRestored) break;
      if (!matchesRestoredPlace(record, tab)) continue;
      first = record;
      break;
    }
    if (first) waiting.delete(first);
    return first;
  }

  // The worker can stop after Chrome opens a requested copy and before its record is saved.
  const copyRequests = saved.filter((tab) => tab.openingCopy);
  const copies = new Set<number>();
  for (const tab of live) {
    if (copyRequests.length === 0) break;
    if (pairs.has(tab)) continue;
    const opener = latestById.get(tab.opener ?? -1);
    const request = copyRequests.findIndex(
      (source) => source.key === opener?.key || (opener === undefined && source.url === tab.url),
    );
    if (request < 0) continue;
    copyRequests.splice(request, 1);
    copies.add(tab.tabId);
  }

  for (const [tab, record] of pairs) {
    const latest = { ...latestById.get(tab.tabId)!, ...moves?.marksFor(tab, record) };
    if (latest.openingCopy) latest.openingCopy = undefined;
    latestById.set(tab.tabId, latest);
    if (!isSame(record, latest)) put.push(latest);
  }
  const added: OpenTab[] = [];
  for (const tab of live) {
    if (pairs.has(tab)) continue;
    const back = takeBack(tab);
    const opener = latestById.get(tab.opener ?? -1);
    const latest = back
      ? asOpen(back, tab, true, seen)
      : asNew(tab, opener, isDormant(tab.group), seen);
    if (copies.has(tab.tabId)) {
      latest.askedForCopy = true;
      latest.fromApp = true;
    }
    latestById.set(tab.tabId, latest);
    added.push(latest);
  }
  for (const record of missing) {
    if (!waiting.has(record)) continue;
    if (NOTHING_TO_FIND.includes(record.url) || record.url.startsWith(ownPages)) {
      remove.push(record.key);
    } else {
      put.push(asAway(record, seen));
    }
  }
  return { put: [...put, ...added], remove, draggedGroups: moves?.draggedGroups ?? [] };
}
