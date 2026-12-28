import { nextCheck } from "@layby/shared";
import { now } from "../../chrome/clock";
import { onTimer, setTimer, soon } from "../../chrome/timers";
import { markToolbar, onSnoozeKey, openPopup } from "../../chrome/toolbar";
import type { Feature, Round } from "../../tabs/feature";
import type { Keeper } from "../../tabs/keeper";
import type { Answer, Problem } from "../../tabs/messages";
import { dropUndo, undoFor } from "../../tabs/undo";
import { bringBack } from "./bring-back";
import { sendAway } from "./send-away";

const TIMER = "snooze";

/** When the timer set by this run of the background code goes off, so it's set only on a change. */
let timerAt: number | null = null;

async function openNow(keeper: Keeper, key: string): Promise<Answer> {
  const { store } = keeper;
  const [tab] = await store.get([key]);
  if (tab?.state !== "snoozed") return { ok: false, problem: "gone" };
  const undo = undoFor([tab], now());
  await store.write({ undo });
  const answer = await bringBack(keeper, [key]);
  if (answer.ok) return { ok: true, undo: undo.id };
  await dropUndo(keeper);
  return answer;
}

async function seen(): Promise<Answer> {
  await markToolbar(false);
  return { ok: true, undo: null };
}

async function round({ keeper, now: at }: Round): Promise<boolean> {
  const { store } = keeper;
  let snoozed = await store.snoozed();
  const due = snoozed.filter(({ until }) => until <= at).map(({ key }) => key);
  const problems = new Set<Problem>();
  for (const key of due) {
    const answer = await bringBack(keeper, [key]);
    if (!answer.ok) problems.add(answer.problem);
  }
  if (due.length > 0) {
    // Read from the records, because a tab can open and then be refused its pin.
    if ((await store.get(due)).some(({ state }) => state === "open")) await markToolbar(true);
    snoozed = await store.snoozed();
  }

  const next = nextCheck(
    snoozed.map(({ until }) => until),
    at,
  );
  if (next !== null && next !== timerAt) {
    await setTimer(TIMER, next);
    timerAt = next;
  }
  if (problems.has("dragging")) soon("after-drag");
  if (problems.has("failed") || problems.has("not-saved")) {
    throw new Error("A snoozed tab couldn't come back yet.");
  }
  return due.length > 0;
}

/** Sends tabs away until a time, and brings them back behind the current one. */
export const snoozeFeature: Feature = {
  name: "snooze",
  listen() {
    timerAt = null;
    onTimer((name) => {
      // It's gone now, and the clock may have been put back since it was set.
      if (name === TIMER) timerAt = null;
    });
    onSnoozeKey(() => {
      openPopup("snooze").catch((error: unknown) => {
        console.error("Layby couldn't open its popup.", error);
      });
    });
  },
  round,
  answer(keeper, message) {
    switch (message.do) {
      case "snooze":
        return sendAway(keeper, message.key, message.until);
      case "back":
        return openNow(keeper, message.key);
      case "seen":
        return seen();
      default:
        return undefined;
    }
  },
};
