import { now } from "../chrome/clock";
import { onAsk } from "../chrome/messages";
import { loadSettings } from "../chrome/settings";
import { onTabChange } from "../chrome/tabs";
import { onTimer, setTimer } from "../chrome/timers";
import { answer } from "./actions";
import { noticeStaying, resumeClosing } from "./close";
import { createKeeper, type Keeper } from "./keeper";
import { forgetOldUndo } from "./undo";

const FORGET_UNDO = "forget-undo";

async function forgetUndoInTime(keeper: Keeper): Promise<void> {
  try {
    const next = await keeper.inTurn(() => forgetOldUndo(keeper));
    if (next !== null) await setTimer(FORGET_UNDO, next);
  } catch (error) {
    console.error("Layby couldn't set when to forget the last undo.", error);
  }
}

/** Everything the background code remembers is made in here, because Chrome can stop it any time. */
export function startBackground(): void {
  const restored = new Set<number>();
  let opening: Promise<Keeper> | null = null;
  let isQueued = false;

  async function makeKeeper(): Promise<Keeper> {
    const keeper = noticeStaying(await createKeeper(restored));
    await resumeClosing(keeper);
    // Chrome can lose timers, so this sets it again on every start.
    void forgetUndoInTime(keeper);
    return keeper;
  }

  function openKeeper(): Promise<Keeper> {
    opening ??= makeKeeper().catch((error: unknown) => {
      opening = null;
      isQueued = false;
      throw error;
    });
    return opening;
  }

  async function syncSoon(): Promise<void> {
    if (isQueued) return;
    isQueued = true;
    try {
      const keeper = await openKeeper();
      await keeper.inTurn(() => {
        isQueued = false;
        return keeper.sync();
      });
    } catch (error) {
      console.error("Layby couldn't compare its records with Chrome's tabs.", error);
    }
  }

  onTabChange(({ restored: id }) => {
    if (id !== undefined) restored.add(id);
    void syncSoon();
  });
  onTimer((name) => {
    if (name !== FORGET_UNDO) return;
    openKeeper()
      .then(forgetUndoInTime)
      .catch((error: unknown) => {
        console.error("Layby couldn't forget the last undo.", error);
      });
  });
  onAsk(async (message) => {
    try {
      const keeper = await openKeeper();
      const result = await answer(keeper, message);
      if (result.ok && result.undo !== null) void forgetUndoInTime(keeper);
      return result;
    } catch (error) {
      console.error(`Layby couldn't ${message.do}.`, error);
      return { ok: false, problem: "failed" };
    }
  });

  void syncSoon();
  loadSettings(now()).catch((error: unknown) => {
    console.error("Layby couldn't load its settings.", error);
  });
}
