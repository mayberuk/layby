import { readRules, wokeLate } from "@layby/shared";
import { now } from "../chrome/clock";
import { onPageStart } from "../chrome/links";
import { type From, onAsk } from "../chrome/messages";
import { loadSettings } from "../chrome/settings";
import { onTabChange, refusal } from "../chrome/tabs";
import { onTimer, setTimer, soon } from "../chrome/timers";
import { loadWatch, rememberStartNoted, saveWatch, startNoted } from "../chrome/watch";
import { NEW_FILES } from "../profiles/new-files";
import { createProfiles, RECONNECT } from "../profiles/profiles";
import { answer } from "./actions";
import { dropArrivals, noteStart } from "./arrivals";
import { noticeStaying, resumeClosing } from "./close";
import type { Feature, Round } from "./feature";
import { createKeeper, type Keeper } from "./keeper";
import type { Answer, Ask } from "./messages";
import { forgetOldUndo } from "./undo";

const FORGET_UNDO = "forget-undo";
const AGAIN = "again";
const AFTER_DRAG = "after-drag";
const TRY_AGAIN_IN = 60_000;

async function forgetUndoInTime(keeper: Keeper): Promise<void> {
  try {
    const next = await keeper.inTurn(() => forgetOldUndo(keeper));
    if (next !== null) await setTimer(FORGET_UNDO, next);
  } catch (error) {
    console.error("Layby couldn't set when to forget the last undo.", error);
  }
}

async function tryAgain(): Promise<void> {
  try {
    await setTimer(AGAIN, now() + TRY_AGAIN_IN);
  } catch (error) {
    console.error("Layby couldn't set when to try again.", error);
  }
}

/** Notes when Chrome started or the computer woke. Overdue tabs wait a while after that. */
async function noteWaking(isStartNoted: boolean): Promise<void> {
  const at = now();
  const watch = await loadWatch(at);
  if (!isStartNoted || wokeLate(watch, at)) await saveWatch({ ...watch, awakeSince: at });
  if (!isStartNoted) await rememberStartNoted();
}

/** Null when Chrome reports no tabs, which says nothing about them. */
async function compare(keeper: Keeper): Promise<Round | null> {
  const { saved, live } = await keeper.sync();
  if (live.length === 0) return null;
  const at = now();
  const settings = await loadSettings(at);
  return {
    keeper,
    saved: settings.linksOn ? saved : await dropArrivals(keeper, saved),
    live,
    settings,
    rules: readRules(settings.shared, settings.linksOn),
    watch: await loadWatch(at),
    now: at,
    draggedGroups: [],
  };
}

/**
 * Compares, then gives each feature its round, comparing again after one that changed something.
 * Only inside `inTurn`.
 */
async function runRounds(keeper: Keeper, features: Feature[]): Promise<void> {
  const { draggedGroups } = keeper;
  const dragged = new Set<number>();
  // Dragged while the features ran, so those that had their round haven't followed it.
  const late = new Set<number>();
  let isFailed = false;
  let isRefused = false;
  let round = await compare(keeper);
  if (!round) return;

  function takeDragged(): number[] {
    for (const id of draggedGroups) dragged.add(id);
    draggedGroups.clear();
    return [...dragged];
  }

  try {
    round.draggedGroups = takeDragged();
    for (const feature of features) {
      if (!feature.round) continue;
      if (!round) {
        round = await compare(keeper);
        if (!round) break;
        for (const id of draggedGroups) late.add(id);
        round.draggedGroups = takeDragged();
      }
      try {
        if (await feature.round(round)) round = null;
      } catch (error) {
        // It may have changed something before it failed.
        round = null;
        if (refusal(error) === "dragging") isRefused = true;
        else {
          isFailed = true;
          console.error(`Layby couldn't finish its ${feature.name} round.`, error);
        }
      }
    }
  } catch (error) {
    isFailed = true;
    throw error;
  } finally {
    for (const id of isFailed || isRefused ? dragged : late) draggedGroups.add(id);
  }
  if (isRefused) soon(AFTER_DRAG);
  if (isFailed) await tryAgain();
}

/** Everything the background code remembers is made in here, because Chrome can stop it any time. */
export function startBackground(
  features: Feature[] = [],
  onStart: (run: () => void) => void = (run) => run(),
): void {
  const restored = new Set<number>();
  const moved = new Set<number>();
  let opening: Promise<Keeper> | null = null;
  let isQueued = false;
  let isStartNoted = false;
  let hasConnected = false;

  async function makeKeeper(): Promise<Keeper> {
    await loadSettings(now()).catch((error: unknown) => {
      console.error("Layby couldn't load its settings.", error);
    });
    isStartNoted = await startNoted();
    const keeper = noticeStaying(await createKeeper(restored, moved));
    keeper.profiles = createProfiles(keeper, () => void runSoon());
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

  async function run(keeper: Keeper): Promise<void> {
    isQueued = false;
    try {
      await noteWaking(isStartNoted);
      isStartNoted = true;
    } catch (error) {
      // Tabs are still recorded, but no feature may close any without knowing this.
      await keeper.sync();
      throw error;
    }
    await runRounds(keeper, features);
  }

  async function runSoon(): Promise<void> {
    if (isQueued) return;
    isQueued = true;
    try {
      const keeper = await openKeeper();
      try {
        await keeper.inTurn(() => run(keeper));
      } finally {
        if (!hasConnected) keeper.profiles?.connect();
        hasConnected = true;
      }
    } catch (error) {
      console.error("Layby couldn't compare its records with Chrome's tabs.", error);
      await tryAgain();
    }
  }

  for (const feature of features) {
    try {
      feature.listen?.();
    } catch (error) {
      console.error(`Layby couldn't listen for ${feature.name}.`, error);
    }
  }
  onTabChange((change) => {
    if (change.restored !== undefined) restored.add(change.restored);
    if (change.moved !== undefined) moved.add(change.moved);
    void runSoon();
  });
  onPageStart((start) => {
    openKeeper()
      .then((keeper) => noteStart(keeper, start))
      .then((isSaved) => {
        if (isSaved) void runSoon();
      })
      .catch((error: unknown) => {
        console.error("Layby couldn't note a link from another app.", error);
      });
  });
  onTimer((name) => {
    if (name === NEW_FILES) return;
    void runSoon();
    if (name === RECONNECT) {
      openKeeper()
        .then((keeper) => keeper.profiles?.connect())
        .catch((error: unknown) => {
          console.error("Layby couldn't connect to its helper again.", error);
        });
    }
    if (name !== FORGET_UNDO) return;
    openKeeper()
      .then(forgetUndoInTime)
      .catch((error: unknown) => {
        console.error("Layby couldn't forget the last undo.", error);
      });
  });

  async function respond(keeper: Keeper, message: Ask, from: From): Promise<Answer> {
    if (
      message.do !== "move" &&
      message.do !== "card" &&
      message.do !== "search" &&
      message.do !== "show"
    ) {
      return answer(keeper, message, features);
    }
    if (from.page !== null) {
      if (!("key" in message)) return { ok: false, problem: "failed" };
      const [tab] = await keeper.store.get([message.key]);
      if (tab?.state !== "open" || tab.tabId !== from.page) return { ok: false, problem: "failed" };
    }
    for (const feature of features) {
      const result = feature.direct?.(keeper, message, from);
      if (result) return result;
    }
    return { ok: false, problem: "failed" };
  }

  onAsk(async (message, from) => {
    try {
      const keeper = await openKeeper();
      const result = await respond(keeper, message, from);
      if (result.ok && result.undo !== null) void forgetUndoInTime(keeper);
      if (result.ok) void runSoon();
      return result;
    } catch (error) {
      console.error(`Layby couldn't ${message.do}.`, error);
      return { ok: false, problem: "failed" };
    }
  });

  onStart(() => void runSoon());
}
