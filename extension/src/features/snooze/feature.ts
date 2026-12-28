import { nextCheck } from "@layby/shared";
import { now } from "../../chrome/clock";
import { onTimer, setTimer, soon } from "../../chrome/timers";
import {
  comingBack,
  markToolbar,
  onSnoozeKey,
  openPopup,
  rememberComingBack,
} from "../../chrome/toolbar";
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

/**
 * Marks the icon once a tab on its way back is open. Also takes `key`, in case noting it failed.
 * Only logs a failure, because the tab matters more than its mark.
 */
async function markReturned({ store }: Keeper, key?: string): Promise<void> {
  try {
    const noted = await comingBack();
    const keys = [...new Set(key === undefined ? noted : [...noted, key])];
    if (keys.length === 0) return;
    const tabs = await store.get(keys);
    if (tabs.some(({ state }) => state === "open")) await markToolbar(true);
    // One still reopening has a tab that the next comparison finds.
    const waiting = tabs.filter((tab) => tab.state !== "open" && tab.reopening !== undefined);
    await rememberComingBack(waiting.map((tab) => tab.key));
  } catch (error) {
    console.error("Layby couldn't mark its icon.", error);
  }
}

/** Noted before the tab opens, so that a stop can't lose the mark it's owed. */
async function noteComingBack(key: string): Promise<void> {
  try {
    await rememberComingBack([...new Set([...(await comingBack()), key])]);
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

/** Pins the tabs that a stop kept from being pinned again. True when there were any. */
async function finishCutShort(keeper: Keeper): Promise<boolean> {
  const tabs = await cutShort;
  const count = tabs.length;
  for (const tab of [...tabs]) {
    await pinAgain(keeper, tab);
    tabs.shift();
  }
  return count > 0;
}

async function round({ keeper, now: at }: Round): Promise<boolean> {
  const isFinished = await finishCutShort(keeper);
  await markReturned(keeper);
  const snoozed = await keeper.store.snoozed();
  const due = snoozed.filter(({ until }) => until <= at).map(({ key }) => key);
  const problems = new Set<Problem>();
  for (const key of due) {
    await noteComingBack(key);
    const answer = await bringBack(keeper, [key]);
    await markReturned(keeper, key);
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
