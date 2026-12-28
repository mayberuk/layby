import { now } from "../../chrome/clock";
import type { Refusal } from "../../chrome/tabs";
import { closeTabs } from "../../tabs/close";
import type { Keeper } from "../../tabs/keeper";
import type { Answer } from "../../tabs/messages";
import type { OpenTab, Undo } from "../../tabs/saved-tab";
import { dropUndo, undoFor } from "../../tabs/undo";

const failed: Answer = { ok: false, problem: "failed" };
const gone: Answer = { ok: false, problem: "gone" };

async function close(keeper: Keeper, tab: OpenTab, until: number, undo: Undo): Promise<Answer> {
  const { store } = keeper;
  const { key } = tab;
  let refused: Refusal | null = null;
  const { closing, stayed } = await closeTabs(
    keeper,
    [{ key, leaving: { to: "snoozed", until } }],
    (_tab, _live, all) => all.length > 1,
    (_key, why) => {
      refused ??= why;
    },
  );
  if (stayed.length > 0) return refused ? { ok: false, problem: refused } : failed;
  if (closing.length === 0) return gone;
  // A comparison forgets blank pages and Layby's own once they close, but this one has to return.
  if ((await store.get([key])).length === 0) {
    await store.write({ put: [{ ...tab, state: "snoozed", snoozedAt: now(), until }] });
  }
  return { ok: true, undo: undo.id };
}

/** Closes a tab until a time still ahead. Only inside `inTurn`. */
export async function sendAway(keeper: Keeper, key: string, until: number): Promise<Answer> {
  const { store } = keeper;
  if (until <= now()) return failed;
  // The undo needs the place the tab is in now.
  await keeper.sync();
  const [tab] = await store.get([key]);
  if (tab?.state !== "open") return gone;
  const undo = undoFor([tab], now());
  await store.write({ undo });
  try {
    const answer = await close(keeper, tab, until, undo);
    if (!answer.ok) await dropUndo(keeper);
    return answer;
  } catch (error) {
    await dropUndo(keeper);
    throw error;
  }
}
