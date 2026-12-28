import { now } from "../chrome/clock";
import { faviconUrl } from "../chrome/favicon";
import { rememberDrag, rememberSession, sessionKnown } from "../chrome/session";
import { openStore, type Store } from "../chrome/store";
import { type LiveTab, liveTabs } from "../chrome/tabs";
import type { Profiles } from "../profiles/profiles";
import { follow } from "./follow";
import type { ClosedTab, OpenTab, SnoozedTab } from "./saved-tab";

export type Keeper = {
  store: Store;
  /** Keys being closed by this run of the background code. */
  closing: Set<string>;
  /** Keys whose send is waiting for another profile's answer in this run of the background code. */
  sending: Set<string>;
  /**
   * Requests from other profiles that a tab was found for in this run, by the tab's id.
   * `mayStart` while Chrome may still report the start of the page, which would save an arrival.
   */
  arrived: Map<number, { requestId: string; mayStart: boolean }>;
  /** Chrome's ids of groups the person dragged, until a round takes them out. */
  draggedGroups: Set<number>;
  /** Missing where nothing is shared, as in most tests. */
  profiles?: Profiles;
  /** Runs one job at a time, in the order they were asked for. */
  inTurn<T>(job: () => Promise<T>): Promise<T>;
  /** Compares the records with Chrome. Only inside `inTurn`. */
  sync(): Promise<{ saved: OpenTab[]; live: LiveTab[]; draggedGroups: number[] }>;
};

function withoutReopening(tab: ClosedTab | SnoozedTab): ClosedTab | SnoozedTab {
  const { reopening: _, ...rest } = tab;
  return rest;
}

/**
 * `restored` holds ids of tabs Chrome restored, and `moved` of those it said had moved. Each is
 * taken out once a comparison that used it is saved.
 */
export async function createKeeper(
  restored: Set<number> = new Set(),
  moved: Set<number> = new Set(),
): Promise<Keeper> {
  const store = await openStore();
  const closing = new Set<string>();
  const sending = new Set<string>();
  const arrived: Keeper["arrived"] = new Map();
  const draggedGroups = new Set<number>();
  // The icon store is one of Layby's own addresses.
  const ownPages = new URL("/", faviconUrl("")).href;
  let isSessionKnown = await sessionKnown();
  let isFirst = true;
  let last: Promise<unknown> = Promise.resolve();

  function inTurn<T>(job: () => Promise<T>): Promise<T> {
    const result = last.then(job);
    last = result.catch(() => {});
    return result;
  }

  async function sync() {
    // One that moves while Chrome answers may be missing from the answer, so it's kept for the next.
    const movedBefore = [...moved];
    const live = await liveTabs();
    const movedByAnswer = new Set(moved);
    const saved = await store.open();
    // Left by an earlier run, whose answers can never arrive, or by a save that failed.
    const leftover = saved.filter((tab) => tab.sending && !sending.has(tab.key));
    for (const tab of leftover) delete tab.sending;
    if (leftover.length > 0) await store.write({ put: leftover });
    if (live.length === 0) return { saved, live, draggedGroups: [...draggedGroups] };

    const savedIds = new Set(saved.map((tab) => tab.tabId));
    const unknown = live.filter((tab) => !savedIds.has(tab.tabId));
    const away = await store.away(unknown.map((tab) => tab.url));
    const used = live.map((tab) => tab.tabId).filter((id) => restored.has(id));
    const {
      put,
      remove,
      draggedGroups: dragged,
    } = follow({
      saved,
      live,
      away,
      restored: new Set(used),
      // Not the live set: a later event is about a change this answer may not show.
      moved: movedByAnswer,
      // Reloading Layby also forgets the session, but the tabs keep their ids.
      newSession: !isSessionKnown && unknown.length === live.length,
      closing,
      now: now(),
      newKey: () => crypto.randomUUID(),
      ownPages,
    });

    // Pinning moves a tab, and Chrome tells of that before it answers. The next comparison finds
    // the tab already pinned, so it would take a move kept for it for the person's own.
    const pinnedBefore = new Set(
      [...saved, ...away].filter((tab) => tab.pinned).map((tab) => tab.key),
    );
    const movedByPin = put
      .filter((tab) => tab.state === "open")
      .filter((tab) => tab.pinned && !pinnedBefore.has(tab.key) && movedByAnswer.has(tab.tabId));

    if (isFirst) {
      const back = new Set(put.map((tab) => tab.key));
      const waiting = await store.reopening();
      put.push(...waiting.filter((tab) => !back.has(tab.key)).map(withoutReopening));
    }
    // Before the new places: once they're saved, nothing else shows that a group was dragged.
    if (dragged.length > 0) await rememberDrag(dragged);
    const isChanged = put.length > 0 || remove.length > 0;
    if (isChanged) await store.write({ put, remove });
    isFirst = false;
    for (const id of used) restored.delete(id);
    for (const id of movedBefore) moved.delete(id);
    for (const { tabId } of movedByPin) moved.delete(tabId);
    for (const id of dragged) draggedGroups.add(id);
    if (!isSessionKnown) {
      await rememberSession();
      isSessionKnown = true;
    }
    return {
      saved: isChanged ? await store.open() : saved,
      live,
      draggedGroups: [...draggedGroups],
    };
  }

  return { store, closing, sending, arrived, draggedGroups, inTurn, sync };
}
