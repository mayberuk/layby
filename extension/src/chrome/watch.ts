import type { Watch } from "@layby/shared";
import * as v from "valibot";
import { announce } from "./changes";

const WatchSchema = v.object({
  awakeSince: v.number(),
  editedAt: v.number(),
  dueAt: v.nullable(v.number()),
});

export async function loadWatch(now: number): Promise<Watch> {
  const { watch: saved } = await chrome.storage.local.get("watch");
  const result = v.safeParse(WatchSchema, saved);
  if (result.success) return result.output;

  // Saved at once, or each later look would start the waits again and nothing would ever close.
  const watch: Watch = { awakeSince: now, editedAt: now, dueAt: null };
  await chrome.storage.local.set<Record<string, unknown>>(
    saved === undefined ? { watch } : { watch, "watch.broken": saved },
  );
  return watch;
}

/**
 * Whether the time Chrome started is saved. Apart from `sessionKnown`, because tabs are still
 * compared, which makes the session known, when saving this time fails.
 */
export async function startNoted(): Promise<boolean> {
  const { startNoted: noted } = await chrome.storage.session.get("startNoted");
  return noted !== undefined;
}

/** Call only after the time is saved. */
export async function rememberStartNoted(): Promise<void> {
  await chrome.storage.session.set({ startNoted: true });
}

export async function saveWatch(watch: Watch): Promise<void> {
  await chrome.storage.local.set({ watch });
  announce("settings");
}
