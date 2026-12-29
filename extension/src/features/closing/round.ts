import { dormantAt, LATE, nextCheck, type Watch, wokeLate } from "@layby/shared";
import { onPageAccess } from "../../chrome/access";
import { now } from "../../chrome/clock";
import { onTabChange, type Refusal } from "../../chrome/tabs";
import { clearTimer, onTimer, setTimer, soon } from "../../chrome/timers";
import { markWaiting } from "../../chrome/toolbar";
import { typedText } from "../../chrome/typed";
import { saveWatch } from "../../chrome/watch";
import { closeTabs, type MayClose } from "../../tabs/close";
import type { Feature, Round } from "../../tabs/feature";
import type { OpenTab } from "../../tabs/saved-tab";
import { closeWaiting, keepWaiting, withoutWaiting } from "./answers";
import { closingOf, mayCloseUnused, waitingLimit } from "./may-close";

const TIMER = "check";
const ACCESS = "access-changed";

/** When the timer set by this run of the background code goes off, so it's set only on a change. */
let timerAt: number | null = null;
/** Website access changed since the tabs were last asked about, so each is asked about again. */
let isAccessNew = false;
/** The number on the icon, once this run of the background code has put it there. */
let shownCount: number | null = null;
/**
 * Tabs found to hold no text that Chrome then wouldn't close. Layby has unloaded them, so they can't
 * be asked again. Forgetting them is safe: the person is asked instead.
 */
type EmptyCheck = Pick<OpenTab, "url" | "lastUsed"> & { revision: number };
let foundEmpty = new Map<string, EmptyCheck>();
let tabRevision = 0;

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

/** Only the count is lost when this fails, so closing goes on. */
async function showCount(count: number): Promise<void> {
  if (count === shownCount) return;
  try {
    await markWaiting(count);
    shownCount = count;
  } catch (error) {
    console.error("Layby couldn't show how many tabs are waiting.", error);
  }
}

type Overdue = { tab: OpenTab; limit: number };

/** Saves which overdue tabs wait for the person. `empty` are those that hold no typed text. */
async function askOverdue(round: Round): Promise<{ empty: Overdue[]; isChanged: boolean }> {
  const { keeper, saved, live, now: at } = round;
  const isAskingAgain = isAccessNew;
  isAccessNew = false;
  try {
    const loaded = new Set(live.filter((tab) => tab.loaded).map(({ tabId }) => tabId));
    const isStillWaiting = (tab: OpenTab) =>
      !isAskingAgain && waitingLimit(tab, round, at) !== null;
    const overdue = saved.flatMap((tab): Overdue[] => {
      const closing = isStillWaiting(tab) ? null : closingOf(tab, round, at);
      return closing && closing.at <= at ? [{ tab, limit: closing.limit }] : [];
    });
    const answers = await Promise.all(
      overdue.map(async ({ tab }) => {
        const before = foundEmpty.get(tab.key);
        const isUntouched =
          before?.url === tab.url &&
          before.lastUsed === tab.lastUsed &&
          before.revision === tabRevision;
        return isUntouched && !loaded.has(tab.tabId) ? "none" : typedText(tab.tabId);
      }),
    );

    const answerOf = new Map(overdue.map(({ tab }, place) => [tab.key, answers[place]!]));
    const waitingOf = (tab: OpenTab): OpenTab["waiting"] => {
      const why = answerOf.get(tab.key);
      if (why && why !== "none") return { at, url: tab.url, why };
      return isStillWaiting(tab) ? tab.waiting : undefined;
    };
    const put = saved.flatMap((tab) => {
      const waiting = waitingOf(tab);
      if (waiting === tab.waiting) return [];
      return [waiting ? { ...tab, waiting } : withoutWaiting(tab)];
    });
    if (put.length > 0) await keeper.store.write({ put });
    if (isAskingAgain && !isAccessNew) await clearTimer(ACCESS);
    await showCount(saved.filter(waitingOf).length);
    const empty = overdue.filter(({ tab }) => answerOf.get(tab.key) === "none");
    return { empty, isChanged: put.length > 0 };
  } catch (error) {
    isAccessNew ||= isAskingAgain;
    throw error;
  }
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

  const checkedAt = tabRevision;
  const { empty, isChanged } = await askOverdue(current);
  if (empty.length === 0) {
    await setNextCheck(watch, nextTime(saved, current));
    return isChanged;
  }

  const refused = new Set<Refusal | null>();
  const hear = (_key: string, why: Refusal | null) => void refused.add(why);
  const wanted = empty.map(({ tab, limit }) => {
    const why = { kind: "unused" as const, ms: limit };
    return { key: tab.key, leaving: { to: "closed" as const, why, closedAt: at } };
  });
  const asked = new Map(empty.map(({ tab }) => [tab.key, tab]));
  const isUnused = mayCloseUnused(current);
  const readyToUnload = new Set<string>();
  const inspected = new Map<string, EmptyCheck>();
  const mayClose: MayClose = (tab, live, all, time) => {
    const before = asked.get(tab.key);
    if (before?.url !== tab.url || before.lastUsed !== tab.lastUsed) return false;
    if (!isUnused(tab, live, all, time)) return false;
    // Tab changes can arrive while the keeper's turn prevents recording a brief visit.
    if (checkedAt !== tabRevision && (live.loaded || !readyToUnload.has(tab.key))) return false;
    if (tab.leaving) readyToUnload.add(tab.key);
    if (!live.loaded) inspected.set(tab.key, { ...before, revision: tabRevision });
    return true;
  };
  const { stayed } = await closeTabs(keeper, wanted, mayClose, hear, "quietly");
  foundEmpty = new Map(
    stayed.flatMap((key) => {
      const checked = inspected.get(key);
      return checked ? [[key, checked]] : [];
    }),
  );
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
    isAccessNew = false;
    shownCount = null;
    foundEmpty = new Map();
    tabRevision = 0;
    onTabChange(() => {
      tabRevision++;
    });
    onTimer((name) => {
      // It's gone now, and the clock may have been put back since it was set.
      if (name === TIMER) timerAt = null;
      // The run that heard of the change may have stopped before its round.
      if (name === ACCESS) isAccessNew = true;
    });
    onPageAccess(() => {
      isAccessNew = true;
      soon(ACCESS);
    });
  },
  round,
  answer(keeper, message) {
    switch (message.do) {
      case "close-waiting":
        return closeWaiting(keeper);
      case "keep-waiting":
        return keepWaiting(keeper);
      default:
        return undefined;
    }
  },
};
