import type { Outcome } from "../rules/match";
import type { Shared } from "../settings";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export const FIRST_WEEK = 7 * DAY;
export const AFTER_WAKING = 2 * HOUR;
export const AFTER_AN_EDIT = 15 * 60_000;
/** A check this far past due means the computer slept, Chrome was closed or something stalled. */
export const LATE = 2 * 60_000;

/** About this profile alone, so never shared. */
export type Watch = { awakeSince: number; editedAt: number; dueAt: number | null };
/** `inUse` means in front in its window, or playing. */
export type Timed = { lastUsed: number; pinned: boolean; kept: boolean; inUse: boolean };
/** `group` is whether it's in a group. */
export type DormantTab = Timed & { outcome: Outcome; group: boolean; movedByHand: boolean };

/** Null when it never closes. */
export function limitFor({ outcome }: { outcome: Outcome }, shared: Shared): number | null {
  if (shared.closesUnused === false) return null;
  return outcome.close === undefined ? shared.closeAfter : outcome.close;
}

/** Null while something else decides what happens to the tab, or when none go dormant. */
export function dormantAt(tab: DormantTab, shared: Shared): number | null {
  const { dormantAfter, closesUnused } = shared;
  const isPlaced = tab.pinned || tab.kept || tab.group || tab.movedByHand;
  if (closesUnused === false || isPlaced || tab.inUse || tab.outcome.matched.length > 0)
    return null;
  return dormantAfter === null ? null : tab.lastUsed + dormantAfter;
}

export function overdueAt(tab: Timed, limit: number | null): number | null {
  if (tab.pinned || tab.kept || limit === null) return null;
  return tab.lastUsed + limit;
}

export function closesAt(
  tab: Timed,
  limit: number | null,
  watch: Watch,
  installedAt: number,
  now: number,
): number | null {
  const due = overdueAt(tab.inUse ? { ...tab, lastUsed: now } : tab, limit);
  if (due === null) return null;
  return Math.max(
    due,
    // Only a tab already overdue on waking is held back.
    due < watch.awakeSince ? watch.awakeSince + AFTER_WAKING : due,
    watch.editedAt + AFTER_AN_EDIT,
    installedAt + FIRST_WEEK,
  );
}

export function wokeLate(watch: Watch, now: number): boolean {
  return watch.dueAt !== null && now - watch.dueAt > LATE;
}

/** The soonest time still ahead. */
export function nextCheck(times: (number | null)[], now: number): number | null {
  const ahead = times.filter((time) => time !== null && time > now) as number[];
  return ahead.length ? ahead.reduce((soonest, time) => Math.min(soonest, time)) : null;
}
