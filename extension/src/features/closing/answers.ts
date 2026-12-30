import { readRules } from "@layby/shared";
import { now } from "../../chrome/clock";
import { loadSettings } from "../../chrome/settings";
import type { Refusal } from "../../chrome/tabs";
import { closeTabs } from "../../tabs/close";
import type { Keeper } from "../../tabs/keeper";
import type { Answer } from "../../tabs/messages";
import type { OpenTab, Undo } from "../../tabs/saved-tab";
import { dropUndo, undoFor } from "../../tabs/undo";
import { duplicateKeys } from "../../tabs/closing";
import { mayCloseWaiting, waitingReason } from "./may-close";

const done: Answer = { ok: true, undo: null };

const byPlace = (a: OpenTab, b: OpenTab) => a.windowId - b.windowId || a.index - b.index;

export function withoutWaiting(tab: OpenTab): OpenTab {
  const { waiting: _, ...rest } = tab;
  return rest;
}

export async function closeWaiting(keeper: Keeper): Promise<Answer> {
  const { store } = keeper;
  const { saved, live } = await keeper.sync();
  const at = now();
  const settings = await loadSettings(at);
  const given = { settings, rules: readRules(settings.shared, settings.linksOn) };
  const duplicates = duplicateKeys(saved, live);
  // Undo opens them in this order, so that each finds its place.
  const wanted = saved.toSorted(byPlace).flatMap((tab) => {
    const why = waitingReason(tab, given, at, duplicates);
    if (!why) return [];
    return [{ tab, key: tab.key, leaving: { to: "closed" as const, why, closedAt: at } }];
  });
  if (wanted.length === 0) return done;

  const undo: Undo = {
    ...undoFor(
      wanted.map(({ tab }) => tab),
      at,
    ),
    onlyClosed: true,
  };
  await store.write({ undo });
  const closed = new Set<string>();
  const refused = new Set<Refusal>();
  const hear = (key: string, why: Refusal | null) => {
    if (why === null) closed.add(key);
    else refused.add(why);
  };
  try {
    const reasons = new Map(wanted.map(({ key, leaving }) => [key, leaving.why]));
    await closeTabs(keeper, wanted, mayCloseWaiting(given, reasons), hear, "quietly");
  } catch (error) {
    if (closed.size === 0) {
      await dropUndo(keeper);
      throw error;
    }
    console.error("Layby couldn't close all waiting tabs.", error);
  }
  if (closed.size === 0) {
    await dropUndo(keeper);
    return { ok: false, problem: refused.has("dragging") ? "dragging" : "failed" };
  }
  if (closed.size < wanted.length) {
    const before = undo.before.filter(({ key }) => closed.has(key));
    await store.write({ undo: { ...undo, before } }).catch(() => {});
    return { ok: true, undo: undo.id, partial: true };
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
