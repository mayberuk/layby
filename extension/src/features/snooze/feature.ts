import { nextCheck } from "@layby/shared";
import { now } from "../../chrome/clock";
import { onTimer, setTimer, soon } from "../../chrome/timers";
import { markToolbar, onSnoozeKey, openPopup } from "../../chrome/toolbar";
import type { Feature, Round } from "../../tabs/feature";
import type { Keeper } from "../../tabs/keeper";
import type { Answer, Problem } from "../../tabs/messages";
import type { SnoozedTab } from "../../tabs/saved-tab";
import { dropUndo, undoFor } from "../../tabs/undo";
import { bringBack, pinAgain, readCutShort } from "./bring-back";
import { sendAway } from "./send-away";

const TIMER = "snooze";

/** When the timer set by this run of the background code goes off, so it's set only on a change. */
let timerAt: number | null = null;
/** The tabs the last run left halfway back, until the first round finishes them. */
let cutShort: Promise<SnoozedTab[]> = Promise.resolve([]);

async function setNextTimer({ store }: Keeper, at: number): Promise<void> {
  const next = nextCheck(
    (await store.snoozed()).map(({ until }) => until),
    at,
  );
  if (next === null || next === timerAt) return;
  await setTimer(TIMER, next);
  timerAt = next;
}

/** Only logs a failure, because the tab matters more than its mark. */
async function markBack(): Promise<void> {
  try {
    await markToolbar(true);
  } catch (error) {
    console.error("Layby couldn't mark its icon.", error);
  }
}

async function openNow(keeper: Keeper, key: string): Promise<Answer> {
  const { store } = keeper;
  const [tab] = await store.get([key]);
  if (tab?.state !== "snoozed") return { ok: false, problem: "gone" };
  const undo = undoFor([tab], now());
  await store.write({ undo });
  const answer = await bringBack(keeper, [key]);
  if (answer.ok) return { ok: true, undo: undo.id };
  await dropUndo(keeper);
  // It may now be due sooner, and no round follows an action that failed.
  await setNextTimer(keeper, now());
  return answer;
}

async function seen(): Promise<Answer> {
  await markToolbar(false);
  return { ok: true, undo: null };
}

/** Does what a stop kept from tabs that Chrome had already opened. True when there were any. */
async function finishCutShort(keeper: Keeper): Promise<boolean> {
  const tabs = await cutShort;
  cutShort = Promise.resolve([]);
  if (tabs.length === 0) return false;
  const records = await keeper.store.get(tabs.map(({ key }) => key));
  const open = new Set(records.filter(({ state }) => state === "open").map(({ key }) => key));
  // One opened before its time was opened by the person, who needs no mark.
  const isDue = ({ until, backAt }: SnoozedTab) => backAt !== null && until <= backAt;
  if (tabs.some((tab) => open.has(tab.key) && isDue(tab))) await markBack();
  for (const tab of tabs) await pinAgain(keeper, tab);
  return true;
}

async function round({ keeper, now: at }: Round): Promise<boolean> {
  const isFinished = await finishCutShort(keeper);
  const snoozed = await keeper.store.snoozed();
  const due = snoozed.filter(({ until }) => until <= at).map(({ key }) => key);
  const problems = new Set<Problem>();
  for (const key of due) {
    const answer = await bringBack(keeper, [key], markBack);
    if (!answer.ok) problems.add(answer.problem);
  }
  await setNextTimer(keeper, at);
  if (problems.has("dragging")) soon("after-drag");
  if (problems.has("failed") || problems.has("not-saved")) {
    throw new Error("A snoozed tab couldn't come back yet.");
  }
  return isFinished || due.length > 0;
}

/** Sends tabs away until a time, and brings them back behind the current one. */
export const snoozeFeature: Feature = {
  name: "snooze",
  listen() {
    timerAt = null;
    cutShort = readCutShort().catch((error: unknown) => {
      console.error("Layby couldn't read which tabs were coming back.", error);
      return [];
    });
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
