import { applyEdit, type Edit } from "@layby/shared";
import { now } from "../chrome/clock";
import { loadSettings, saveSettings } from "../chrome/settings";
import { goToTab, placeTab, setPinned } from "../chrome/tabs";
import type { Feature } from "./feature";
import type { Keeper } from "./keeper";
import type { Answer, Ask } from "./messages";
import type { RestoredPrefs } from "./saved-tab";
import { saveShared } from "./shared";
import { answering, dropUndo, reopen, undo, undoFor } from "./undo";

const done: Answer = { ok: true, undo: null };
const gone: Answer = { ok: false, problem: "gone" };
const failed: Answer = { ok: false, problem: "failed" };

async function goTo({ store }: Keeper, key: string): Promise<Answer> {
  const [tab] = await store.get([key]);
  if (tab?.state !== "open") return gone;
  await goToTab(tab.tabId);
  return done;
}

async function pin(keeper: Keeper, key: string, pinned: boolean): Promise<Answer> {
  const { store } = keeper;
  // The undo needs the place the tab is in now.
  await keeper.sync();
  const [before] = await store.get([key]);
  if (before?.state !== "open") return gone;
  const saved = undoFor([before], now());
  await store.write({ undo: saved });

  let isChanged = false;
  try {
    await setPinned(before.tabId, pinned);
    isChanged = true;
    const { saved: open } = await keeper.sync();
    const tab = open.find((each) => each.key === key);
    if (pinned && tab) await store.write({ put: [{ ...tab, pinnedBy: "person" }] });
  } catch (error) {
    if (isChanged) {
      // Marked as Layby's own move, or the next comparison would take it for the person's.
      const moving = { ...before, moving: true };
      // Chrome dropped the group if this was its only tab, and then makes another.
      if (moving.parkedIn !== undefined) moving.parkedIn = "new";
      await store.write({ put: [moving] }).catch(() => {});
      await placeTab(before.tabId, before).catch(() => {});
    }
    await dropUndo(keeper);
    throw error;
  }
  return { ok: true, undo: saved.id };
}

async function keep({ store }: Keeper, key: string, kept: boolean): Promise<Answer> {
  const [tab] = await store.get([key]);
  if (tab?.state !== "open") return gone;
  if (tab.kept !== kept) await store.write({ put: [{ ...tab, kept }] });
  return done;
}

async function edit(keeper: Keeper, change: Edit, prefs?: RestoredPrefs): Promise<Answer> {
  const at = now();
  const { shared, ask, findable } = await loadSettings(at);
  const next = applyEdit(shared, change, at);
  const changed = next !== shared;
  if (!changed && !prefs) return done;
  const saved = {
    ...undoFor([], at),
    ...(changed && { shared }),
    ...(prefs && { prefs: { ask: ask ?? "card", findable: findable ?? true } }),
  };
  await saveShared(keeper, changed ? next : null, saved, at, prefs);
  return { ok: true, undo: saved.id };
}

async function prefer(prefs: Extract<Ask, { do: "prefer" }>["prefs"]): Promise<Answer> {
  await saveSettings({ ...(await loadSettings(now())), ...prefs });
  return done;
}

async function reopenIn(keeper: Keeper, key: string, windowId: number): Promise<Answer> {
  const { store } = keeper;
  const [tab] = await store.get([key]);
  if (!tab || tab.state === "open") return gone;
  const saved = undoFor([tab], now());
  await store.write({ undo: saved });
  const answer = await reopen(keeper, tab, { windowId });
  if (answer.ok) return { ok: true, undo: saved.id };
  await dropUndo(keeper);
  return answer;
}

async function remove({ store }: Keeper, key: string): Promise<Answer> {
  const [tab] = await store.get([key]);
  if (tab?.state !== "closed") return gone;
  const saved = undoFor([tab], now());
  await store.write({ remove: [key], undo: saved });
  return { ok: true, undo: saved.id };
}

async function clear({ store }: Keeper): Promise<Answer> {
  const tabs = await store.closed();
  if (tabs.length === 0) return done;
  const saved = undoFor(tabs, now());
  await store.write({ remove: tabs.map((tab) => tab.key), undo: saved });
  return { ok: true, undo: saved.id };
}

async function look(keeper: Keeper): Promise<Answer> {
  await keeper.sync();
  return done;
}

async function act(keeper: Keeper, message: Ask, features: Feature[]): Promise<Answer> {
  switch (message.do) {
    case "look":
      return look(keeper);
    case "go":
      return goTo(keeper, message.key);
    case "pin":
      return pin(keeper, message.key, message.pinned);
    case "keep":
      return keep(keeper, message.key, message.kept);
    case "edit":
      return edit(keeper, message.edit);
    case "restore":
      return edit(keeper, { type: "restore", shared: message.shared }, message.prefs);
    case "prefer":
      return prefer(message.prefs);
    case "connect":
      keeper.profiles?.connect();
      return done;
    case "reopen":
      return reopenIn(keeper, message.key, message.windowId);
    case "remove":
      return remove(keeper, message.key);
    case "clear":
      return clear(keeper);
    case "undo":
      return undo(keeper, message.id);
  }
  for (const feature of features) {
    const answered = feature.answer?.(keeper, message);
    if (answered) return answered;
  }
  return failed;
}

/** A message that isn't handled here goes to the features, in order. */
export function answer(keeper: Keeper, message: Ask, features: Feature[] = []): Promise<Answer> {
  return keeper.inTurn(() => answering(() => act(keeper, message, features)));
}
