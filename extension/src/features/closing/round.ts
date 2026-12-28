import { dormantAt, LATE, nextCheck, type Watch, wokeLate } from "@layby/shared";
import { now } from "../../chrome/clock";
import type { Refusal } from "../../chrome/tabs";
import { onTimer, setTimer, soon } from "../../chrome/timers";
import { saveWatch } from "../../chrome/watch";
import { closeTabs } from "../../tabs/close";
import type { Feature, Round } from "../../tabs/feature";
import type { OpenTab } from "../../tabs/saved-tab";
import { closingOf, mayCloseUnused } from "./may-close";

const TIMER = "check";

/** When the timer set by this run of the background code goes off, so it's set only on a change. */
let timerAt: number | null = null;

/** The soonest time still ahead at which a tab closes or goes dormant. */
function nextTime(tabs: OpenTab[], round: Round): number | null {
  const { settings, rules, now: at } = round;
  const times = tabs.flatMap((tab) => [
    closingOf(tab, round, at)?.at ?? null,
    dormantAt(
      {
        ...tab,
        outcome: rules.settle(tab),
        group: tab.group !== null,
        inUse: tab.active || tab.audible,
      },
      settings.shared,
    ),
  ]);
  return nextCheck(times, at);
}

async function setNextCheck(watch: Watch, dueAt: number | null): Promise<void> {
  // Set before it's saved. A stop in between then leaves an older time saved, which at worst makes
  // overdue tabs wait two hours more.
  if (dueAt !== null && dueAt !== timerAt) {
    await setTimer(TIMER, dueAt);
    timerAt = dueAt;
  }
  if (dueAt !== watch.dueAt) await saveWatch({ ...watch, dueAt });
}

async function round(given: Round): Promise<boolean> {
  const { keeper, saved, now: at } = given;
  let { watch } = given;
  const wakeAt = async (time: number) => {
    watch = { ...watch, awakeSince: time };
    await saveWatch(watch);
  };
  // It can have slept while the other features had their rounds.
  if (wokeLate(watch, at)) await wakeAt(at);
  const current: Round = { ...given, watch };

  const overdue = saved.flatMap((tab) => {
    const closing = closingOf(tab, current, at);
    if (!closing || closing.at > at) return [];
    const why = { kind: "unused" as const, ms: closing.limit };
    return [{ key: tab.key, leaving: { to: "closed" as const, why, closedAt: at } }];
  });
  if (overdue.length === 0) {
    await setNextCheck(watch, nextTime(saved, current));
    return false;
  }

  const refused = new Set<Refusal | null>();
  const hear = (_key: string, why: Refusal | null) => void refused.add(why);
  await closeTabs(keeper, overdue, mayCloseUnused(current), hear, "quietly");
  if (now() - at > LATE) await wakeAt(now());
  const left = await keeper.store.open();
  await setNextCheck(watch, nextTime(left, { ...given, watch }));
  if (refused.has("dragging")) soon("after-drag");
  if (refused.has("failed")) throw new Error("An unused tab couldn't be closed yet.");
  return true;
}

/** Closes tabs that weren't used for their whole limit, and sets the timer for the next one. */
export const closingFeature: Feature = {
  name: "closing",
  listen() {
    timerAt = null;
    onTimer((name) => {
      // It's gone now, and the clock may have been put back since it was set.
      if (name === TIMER) timerAt = null;
    });
  },
  round,
};
