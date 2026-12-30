import * as v from "valibot";
import { now } from "../chrome/clock";
import { loadSettings } from "../chrome/settings";
import {
  currentWindowId,
  type LiveTab,
  openTab,
  type Place,
  placeTab,
  type Refusal,
  refusal,
  removeTab,
} from "../chrome/tabs";
import { closeTabs } from "./close";
import type { Keeper } from "./keeper";
import type { Answer, Problem } from "./messages";
import {
  type ClosedTab,
  type Group,
  type Leaving,
  type OpenTab,
  OpenTabSchema,
  type SavedTab,
  type SnoozedTab,
  type Undo,
  wasClosedAsDuplicate,
} from "./saved-tab";
import { saveShared } from "./shared";

export const UNDO_LASTS = 10 * 60_000;

type AwayTab = ClosedTab | SnoozedTab;
type Marks = Pick<OpenTab, "kept" | "pinnedBy" | "putIn" | "parkedIn" | "movedByHand" | "dormant">;

const NO_MARKS: Marks = {
  kept: false,
  pinnedBy: null,
  putIn: undefined,
  parkedIn: undefined,
  movedByHand: false,
  dormant: false,
};
/** Only these. A whole record would also bring its state and tab id. */
const marksOf = (
  { kept, pinnedBy, putIn, parkedIn, movedByHand, dormant, group }: SavedTab,
  live: LiveTab[],
): Marks => ({
  kept,
  pinnedBy,
  putIn,
  // When the group has gone, putting the tab back makes a new one.
  parkedIn:
    parkedIn === undefined || live.some((tab) => tab.group?.id === group?.id) ? parkedIn : "new",
  movedByHand,
  dormant,
});

export function undoFor(before: SavedTab[], now: number): Undo {
  return { id: crypto.randomUUID(), madeAt: now, before };
}

/** Whether undoing would take a tab out of a group the person has put it in since. */
const isRegrouped = (tab: OpenTab, before: OpenTab) =>
  tab.group !== null &&
  tab.group.id !== before.group?.id &&
  !tab.putIn &&
  tab.parkedIn === undefined;

const isOver = (undo: Undo) => now() - undo.madeAt >= UNDO_LASTS;

/** Forgets an undo that is too old. Otherwise gives the time to call this again. */
export async function forgetOldUndo({ store }: Keeper): Promise<number | null> {
  const saved = await store.undo();
  if (!saved) return null;
  if (!isOver(saved)) return saved.madeAt + UNDO_LASTS;
  await store.write({ undo: null });
  return null;
}

/** Drops the undo of an action that failed. If that fails too, it is forgotten in ten minutes. */
export async function dropUndo({ store }: Keeper): Promise<void> {
  await store.write({ undo: null }).catch(() => {});
}

/** Turns an error into the answer a page can show, and logs one that isn't part of normal use. */
export async function answering(work: () => Promise<Answer>): Promise<Answer> {
  try {
    return await work();
  } catch (error) {
    // Only a failed save throws these. Chrome's refusals are plain errors.
    const problem: Problem = error instanceof DOMException ? "not-saved" : refusal(error);
    if (problem === "not-saved" || problem === "failed") {
      console.error("Layby couldn't do what a page asked.", error);
    }
    return { ok: false, problem };
  }
}

async function openIn(url: string, windowId: number) {
  try {
    return { tabId: await openTab({ url, windowId }), windowId, isFallback: false };
  } catch (error) {
    if (refusal(error) !== "gone") throw error;
    const current = await currentWindowId();
    return {
      tabId: await openTab({ url, windowId: current }),
      windowId: current,
      isFallback: true,
    };
  }
}

async function openAgain(
  keeper: Keeper,
  tab: AwayTab,
  where: Partial<Place>,
  marks: Marks,
): Promise<void> {
  const { store } = keeper;
  const { reopening: _, ...listed } = tab;
  // After a stop, a tab with this address and no record is taken for the reopened one, so every
  // tab already here needs its record first.
  await keeper.sync();
  const since = now();
  const wantedWindow = where.windowId ?? (await currentWindowId());
  // The marks go in now, because a stop before the next save makes this the open record.
  const waiting = { ...listed, ...marks, lastUsed: since, reopening: since };
  await store.write({ put: [waiting] });

  let opened: Awaited<ReturnType<typeof openIn>> | null = null;
  try {
    opened = await openIn(tab.url, wantedWindow);
    const { tabId, windowId } = opened;
    const record = v.parse(OpenTabSchema, {
      ...waiting,
      state: "open",
      tabId,
      windowId,
      active: false,
      // Its record has the place it left, so the comparison would take this one for a move.
      moving: true,
    });
    await store.write({ put: [record] });
  } catch (error) {
    // A page nobody has used can't ask "Leave site?", so this wait ends. If Chrome refuses, the
    // record goes on waiting and the next comparison pairs it with the tab.
    const isShut =
      !opened ||
      (await removeTab(opened.tabId).then(
        () => true,
        (refused) => refusal(refused) === "gone",
      ));
    if (isShut) await store.write({ put: [listed] }).catch(() => {});
    throw error;
  }

  const { tabId, windowId, isFallback } = opened;
  const { pinned = false, group = null } = where;
  const index = isFallback ? -1 : (where.index ?? -1);
  if (pinned || group || index !== -1) await placeTab(tabId, { windowId, index, pinned, group });
  // The tab is open and saved. If this fails, the new tab's own events compare again.
  await keeper.sync().catch(() => {});
}

/** Opens a tab behind the current one, at the end of the window unless `where` has a place. */
export function reopen(
  keeper: Keeper,
  tab: ClosedTab | SnoozedTab,
  where: Partial<Place>,
): Promise<Answer> {
  return answering(async () => {
    if (tab.state === "closed" && wasClosedAsDuplicate(tab.why)) {
      const { live } = await keeper.sync();
      await openAgain(keeper, { ...tab, askedForCopy: true }, tab, marksOf(tab, live));
    } else {
      await openAgain(keeper, tab, where, NO_MARKS);
    }
    return { ok: true, undo: null };
  });
}

const leavingLike = (tab: AwayTab): Leaving =>
  tab.state === "closed"
    ? { to: "closed", why: tab.why, closedAt: tab.closedAt }
    : { to: "snoozed", until: tab.until };

/** Whether a tab went the way `before` says, and not by the person's own hand since. */
function isBack(tab: SavedTab | undefined, before: AwayTab): boolean {
  if (tab?.url !== before.url) return false;
  return before.state === "closed"
    ? tab.state === "closed" && tab.closedAt === before.closedAt
    : tab.state === "snoozed" && tab.until === before.until;
}

/** Closes tabs that were away before the action. */
async function sendBack(
  keeper: Keeper,
  pairs: { before: AwayTab; tab: OpenTab }[],
  undoId: string,
): Promise<Problem | null> {
  const { store } = keeper;
  const earlier = new Map(pairs.map(({ before }) => [before.key, before]));
  // The open record now belongs to the new address. Undoing twice makes the same key.
  const copies = pairs
    .filter(({ before, tab }) => before.url !== tab.url)
    .map(({ before }) => ({ ...before, key: `${before.key}:${undoId}` }));
  const dropCopies = () => store.write({ remove: copies.map((tab) => tab.key) }).catch(() => {});

  /** Puts back what reopening dropped, such as the group. */
  async function restore(before: AwayTab): Promise<void> {
    await keeper.sync();
    const [tab] = await store.get([before.key]);
    if (isBack(tab, before)) await store.write({ put: [before] });
  }

  if (copies.length > 0) await store.write({ put: copies });
  let refused: Refusal | null = null;
  try {
    const { stayed } = await closeTabs(
      keeper,
      pairs.map(({ before, tab }) => ({
        key: tab.key,
        leaving:
          before.url === tab.url
            ? leavingLike(before)
            : { to: "closed", why: { kind: "person" }, closedAt: now() },
      })),
      (_tab, _live, all) => all.length > pairs.length,
      (key, why) => {
        refused ??= why;
        const before = earlier.get(key);
        if (why || !before) return;
        keeper
          .inTurn(() => restore(before))
          .catch((error: unknown) => {
            console.error("Layby couldn't put back all it knew about a closed tab.", error);
          });
      },
    );
    if (stayed.length === 0) return null;
  } catch (error) {
    await dropCopies();
    throw error;
  }
  await dropCopies();
  return refused ?? "failed";
}

/** Only inside `inTurn`. When it fails, the undo is kept so that it can be tried again. */
export function undo(keeper: Keeper, id: string): Promise<Answer> {
  return answering(async () => {
    const { store } = keeper;
    const saved = await store.undo();
    if (saved && isOver(saved)) {
      // Its timer was missed.
      await dropUndo(keeper);
      return { ok: false, problem: "gone" };
    }
    if (saved?.id !== id) return { ok: false, problem: "gone" };
    if (saved.shared || saved.prefs) {
      const at = now();
      const { shared } = await loadSettings(at);
      // Later than the value it replaces, so that it wins in the other profiles too.
      const changedAt = Math.max(at, shared.changedAt + 1);
      const previous = saved.shared ? { ...saved.shared, changedAt } : null;
      await saveShared(keeper, previous, null, at, saved.prefs);
      return { ok: true, undo: null };
    }

    const { live } = await keeper.sync();
    const keys = saved.before.map((tab) => tab.key);
    const latest = new Map((await store.get(keys)).map((tab) => [tab.key, tab]));
    const put: SavedTab[] = [];
    const toSendBack: { before: AwayTab; tab: OpenTab }[] = [];
    const toPlace: { before: OpenTab; tab: OpenTab }[] = [];
    const toOpen: { before: OpenTab; tab: AwayTab }[] = [];
    for (const before of saved.before) {
      const tab = latest.get(before.key);
      if (
        saved.onlyClosed &&
        (tab?.state !== "closed" ||
          (tab.why.kind !== "unused" && !wasClosedAsDuplicate(tab.why)) ||
          tab.closedAt !== saved.madeAt ||
          tab.url !== before.url)
      ) {
        continue;
      }
      if (before.state !== "open") {
        if (tab?.state === "open") toSendBack.push({ before, tab });
        // A tab that moved on and was closed has this key now, and stays listed.
        else if (tab && tab.url !== before.url) put.push({ ...before, key: `${before.key}:${id}` });
        else put.push(before);
      } else if (tab?.state === "open" && isRegrouped(tab, before)) {
        return { ok: false, problem: "moved" };
      } else if (tab?.state === "open") toPlace.push({ before, tab });
      else if (tab) toOpen.push({ before, tab });
      else return { ok: false, problem: "gone" };
    }

    if (saved.onlyClosed && toOpen.length === 0) {
      await dropUndo(keeper);
      return { ok: false, problem: "gone" };
    }

    if (toSendBack.length > 0) {
      const problem = await sendBack(keeper, toSendBack, id);
      if (problem) return { ok: false, problem };
    }
    // A group that went with its last tab comes back with a new id, which the rest have to join.
    const regrouped = new Map<number, Group>();
    for (const { before, tab } of toOpen) {
      const joined = before.group && regrouped.get(before.group.id);
      const marks = marksOf(before, live);
      if (joined && marks.parkedIn !== undefined) marks.parkedIn = joined.id;
      const reopening =
        tab.state === "closed" && wasClosedAsDuplicate(tab.why)
          ? { ...tab, askedForCopy: true }
          : tab;
      await openAgain(keeper, reopening, { ...before, group: joined ?? before.group }, marks);
      const [opened] = await store.get([before.key]);
      if (before.group && opened?.group) regrouped.set(before.group.id, opened.group);
    }

    // Marked as Layby's own moves, or a stop halfway would leave them looking like the person's.
    const asMoving = toPlace.map(({ tab }) => ({ ...tab, moving: true }));
    if (asMoving.length > 0) {
      const placing = toPlace.map(({ before, tab }) => ({
        ...tab,
        putIn: before.putIn,
        parkedIn: marksOf(before, live).parkedIn,
        moving: true,
      }));
      await store.write({ put: placing });
    }
    try {
      for (const { before, tab } of toPlace) {
        const isWindowThere = live.some(({ windowId }) => windowId === before.windowId);
        const { windowId, index } = isWindowThere ? before : tab;
        await placeTab(tab.tabId, { ...before, windowId, index });
      }
      if (toPlace.length > 0) {
        const { saved: open } = await keeper.sync();
        const byKey = new Map(open.map((tab) => [tab.key, tab]));
        for (const { before } of toPlace) {
          const tab = byKey.get(before.key);
          const { kept, pinnedBy, movedByHand, dormant, fromApp, askedForCopy } = before;
          const marks = { kept, pinnedBy, movedByHand, dormant, fromApp, askedForCopy };
          if (tab) put.push({ ...tab, ...marks });
        }
      }
      if (put.length > 0) await store.write({ put, undo: null });
    } catch (error) {
      // A comparison may have saved the tab as placed, and dropped marks that went with that.
      await store.write({ put: asMoving }).catch(() => {});
      for (const { tab } of toPlace) await placeTab(tab.tabId, tab).catch(() => {});
      // A refused change causes no event, so nothing else would clear the marks before the
      // person's next move.
      await keeper.sync().catch(() => {});
      throw error;
    }
    if (put.length === 0) await dropUndo(keeper);
    return { ok: true, undo: null };
  });
}
