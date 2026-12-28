import { now } from "../../chrome/clock";
import type { Keeper } from "../../tabs/keeper";
import type { Answer, Problem } from "../../tabs/messages";
import { answering, reopen } from "../../tabs/undo";

const TRY_AGAIN_IN = 60 * 60_000;

async function bringOneBack(keeper: Keeper, key: string): Promise<Problem | null> {
  const { store } = keeper;
  const [tab] = await store.get([key]);
  if (tab?.state !== "snoozed") return "gone";
  const { windowId, kept, pinnedBy } = tab;
  // A pin made in the tab bar has no name on it, so only a rule's is left for the rules to redo.
  const pinned = tab.pinned && pinnedBy !== "rule";
  // Saved with the tab as it opens, so a stop can't lose that it came back.
  const returning = { ...tab, backAt: now(), joined: null };
  const answer = await reopen(keeper, returning, { windowId, pinned });

  const [left] = await store.get([key]);
  if (left?.state === "open" && (kept || (left.pinned && pinnedBy))) {
    await store.write({ put: [{ ...left, kept, pinnedBy: left.pinned ? pinnedBy : null }] });
  }
  // One still marked as reopening has a tab that couldn't be saved, which the next comparison finds.
  if (left?.state === "snoozed" && left.reopening === undefined) {
    const isRefused = !answer.ok && answer.problem === "cannot-open";
    await store.write({ put: [{ ...tab, until: isRefused ? now() + TRY_AGAIN_IN : tab.until }] });
  }
  return answer.ok ? null : answer.problem;
}

/**
 * The one way a snoozed tab returns, whatever ended the snooze. Only inside `inTurn`. Tries every
 * tab, and answers with the first problem. One that can't open stays snoozed.
 */
export function bringBack(keeper: Keeper, keys: string[]): Promise<Answer> {
  return answering(async () => {
    const { live } = await keeper.sync();
    // Chrome would open a window for it, in front of whatever the person is doing.
    if (live.length === 0) return { ok: false, problem: "gone" };
    let problem: Problem | null = null;
    for (const key of keys) {
      const found = await bringOneBack(keeper, key);
      problem ??= found;
    }
    return problem ? { ok: false, problem } : { ok: true, undo: null };
  });
}
