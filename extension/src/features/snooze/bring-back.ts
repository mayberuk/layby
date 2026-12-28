import { now } from "../../chrome/clock";
import { openStore } from "../../chrome/store";
import { setPinned } from "../../chrome/tabs";
import type { Keeper } from "../../tabs/keeper";
import type { Answer, Problem } from "../../tabs/messages";
import type { SavedTab, SnoozedTab } from "../../tabs/saved-tab";
import { answering, reopen } from "../../tabs/undo";

const TRY_AGAIN_IN = 60 * 60_000;

// A pin made in the tab bar has no name on it, so only a rule's is left for the rules to redo.
const isPinnedByHand = ({ pinned, pinnedBy }: SnoozedTab) => pinned && pinnedBy !== "rule";

/**
 * Saves the person's marks with each record of a returning tab, and pins and announces it before
 * it's saved as open. Until then it's marked as reopening, which is all the next start has to go by.
 */
function returningWhole(keeper: Keeper, tab: SnoozedTab, onOpen: () => Promise<void>): Keeper {
  const { store } = keeper;
  const { key, kept, pinnedBy } = tab;
  const withMarks = (saved: SavedTab): SavedTab =>
    saved.key === key ? { ...saved, kept, pinnedBy } : saved;

  async function write(change: Parameters<typeof store.write>[0]): Promise<void> {
    const put = change.put?.map(withMarks);
    for (const saved of put ?? []) {
      if (saved.key !== key || saved.state !== "open") continue;
      // `reopen` pins it again, and answers why if Chrome still refuses.
      if (isPinnedByHand(tab)) await setPinned(saved.tabId, true).catch(() => {});
      await onOpen();
    }
    await store.write({ ...change, put });
  }

  return { ...keeper, store: { ...store, write } };
}

async function bringOneBack(
  keeper: Keeper,
  key: string,
  onOpen: () => Promise<void>,
): Promise<Problem | null> {
  const { store } = keeper;
  const [tab] = await store.get([key]);
  if (tab?.state !== "snoozed") return "gone";
  // Saved with the tab as it opens, so a stop can't lose that it came back.
  const returning = { ...tab, backAt: now(), joined: null };
  const answer = await reopen(returningWhole(keeper, tab, onOpen), returning, {
    windowId: tab.windowId,
    pinned: isPinnedByHand(tab),
  });

  const [left] = await store.get([key]);
  // One still marked as reopening has a tab that couldn't be saved, which the next comparison finds.
  if (left?.state === "snoozed" && left.reopening === undefined) {
    const isRefused = !answer.ok && answer.problem === "cannot-open";
    await store.write({ put: [{ ...tab, until: isRefused ? now() + TRY_AGAIN_IN : tab.until }] });
  }
  return answer.ok ? null : answer.problem;
}

/**
 * The one way a snoozed tab returns, whatever ended the snooze. Only inside `inTurn`. Tries every
 * tab, and answers with the first problem. One that can't open stays snoozed. `onOpen` runs for
 * each tab Chrome opens, before it's saved as open, and must not throw.
 */
export function bringBack(
  keeper: Keeper,
  keys: string[],
  onOpen: () => Promise<void> = async () => {},
): Promise<Answer> {
  return answering(async () => {
    const { live } = await keeper.sync();
    // Chrome would open a window for it, in front of whatever the person is doing.
    if (live.length === 0) return { ok: false, problem: "gone" };
    let problem: Problem | null = null;
    for (const key of keys) {
      const found = await bringOneBack(keeper, key, onOpen);
      problem ??= found;
    }
    return problem ? { ok: false, problem } : { ok: true, undo: null };
  });
}

/**
 * The tabs that were returning when the background code stopped. Only before the first comparison,
 * which takes that mark off.
 */
export async function readCutShort(): Promise<SnoozedTab[]> {
  const tabs = await (await openStore()).reopening();
  // Undoing a snooze also reopens a tab, but leaves `backAt` as it was before the tab went.
  return tabs
    .filter((tab) => tab.state === "snoozed")
    .filter(({ backAt, snoozedAt }) => backAt !== null && backAt >= snoozedAt);
}

/** Pins a tab again whose return was cut short. A comparison has to follow. */
export async function pinAgain({ store }: Keeper, tab: SnoozedTab): Promise<void> {
  const [open] = await store.get([tab.key]);
  if (open?.state !== "open" || open.pinned || !isPinnedByHand(tab)) return;
  // Saved first and as Layby's own move, or a stop would leave the pin looking like a new one.
  await store.write({ put: [{ ...open, pinnedBy: tab.pinnedBy, moving: true }] });
  await setPinned(open.tabId, true);
}
