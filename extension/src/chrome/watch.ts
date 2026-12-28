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

export async function saveWatch(watch: Watch): Promise<void> {
  await chrome.storage.local.set({ watch });
  announce("settings");
}
