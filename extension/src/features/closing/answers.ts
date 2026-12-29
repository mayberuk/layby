import { readRules } from "@layby/shared";
import { now } from "../../chrome/clock";
import { loadSettings } from "../../chrome/settings";
import type { Refusal } from "../../chrome/tabs";
import { closeTabs } from "../../tabs/close";
import type { Keeper } from "../../tabs/keeper";
import type { Answer } from "../../tabs/messages";
import type { OpenTab } from "../../tabs/saved-tab";
import { dropUndo, undoFor } from "../../tabs/undo";
import { mayCloseWaiting, waitingLimit } from "./may-close";

const done: Answer = { ok: true, undo: null };

const byPlace = (a: OpenTab, b: OpenTab) => a.windowId - b.windowId || a.index - b.index;

export function withoutWaiting(tab: OpenTab): OpenTab {
  const { waiting: _, ...rest } = tab;
  return rest;
}

export async function closeWaiting(keeper: Keeper): Promise<Answer> {
  const { store } = keeper;
  const { saved } = await keeper.sync();
  const at = now();
  const settings = await loadSettings(at);
  const given = { settings, rules: readRules(settings.shared, settings.linksOn) };
  // Undo opens them in this order, so that each finds its place.
  const wanted = saved.toSorted(byPlace).flatMap((tab) => {
    const ms = waitingLimit(tab, given, at);
    if (ms === null) return [];
    const why = { kind: "unused" as const, ms };
    return [{ tab, key: tab.key, leaving: { to: "closed" as const, why, closedAt: at } }];
  });
  if (wanted.length === 0) return done;

  const undo = undoFor(
    wanted.map(({ tab }) => tab),
    at,
  );
  await store.write({ undo });
  const refused = new Set<Refusal | null>();
  const hear = (_key: string, why: Refusal | null) => void refused.add(why);
  let closed: string[];
  try {
    ({ closing: closed } = await closeTabs(
      keeper,
      wanted,
      mayCloseWaiting(given),
      hear,
      "quietly",
    ));
  } catch (error) {
    await dropUndo(keeper);
    throw error;
  }
  if (closed.length === 0) {
    await dropUndo(keeper);
    return { ok: false, problem: refused.has("dragging") ? "dragging" : "failed" };
  }
  if (closed.length < wanted.length) {
    const before = undo.before.filter(({ key }) => closed.includes(key));
    // The tabs have closed by now, so failing to save this isn't a failure to close them.
    await store.write({ undo: { ...undo, before } }).catch(() => {});
  }
  return { ok: true, undo: undo.id };
}

export async function keepWaiting(keeper: Keeper): Promise<Answer> {
  const { saved } = await keeper.sync();
  const lastUsed = now();
  const put = saved
    .filter((tab) => tab.waiting)
    .map((tab) => ({ ...withoutWaiting(tab), lastUsed }));
  if (put.length > 0) await keeper.store.write({ put });
  return done;
}
