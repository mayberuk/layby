import { hasAllRulesOf, joinShared, type Shared, SharedSchema } from "@layby/shared";
import { isNewer, type SharedCopy } from "@layby/shared/protocol";
import * as v from "valibot";

/** What this profile sends of its rules, or null before the first edit. */
export function copyOf(shared: Shared, me: string): SharedCopy | null {
  if (shared.changedAt === 0) return null;
  // Rules without members were made here, before they were ever shared.
  const value = shared.members ? shared : { ...shared, members: [me] };
  return { changedAt: shared.changedAt, value };
}

// Version 1 drops these when it saves, so a copy without one keeps what this profile has.
const LATER = ["closesUnused", "closesDuplicates", "otherLink", "snooze"] as const;

/**
 * What to save when a value arrives, or null to keep what's here. A joined one is sent back, as is
 * one that lacked a choice: filled in, it's a new change, for the profiles that took it without.
 */
export function arriving(
  copy: SharedCopy,
  shared: Shared,
  me: string,
  now: number,
): { shared: Shared; isJoined: boolean } | null {
  const read = v.safeParse(SharedSchema, copy.value);
  if (!read.success) return null;
  const {
    closesUnused = shared.closesUnused,
    closesDuplicates = shared.closesDuplicates,
    otherLink = shared.otherLink,
    snooze = shared.snooze,
  } = read.output;
  const theirs = { ...read.output, closesUnused, closesDuplicates, otherLink, snooze };
  if (!isNewer({ changedAt: theirs.changedAt, value: theirs }, copyOf(shared, me))) return null;

  // Not just whether it lists me: rules I only received would then join every later value, and
  // bring back what was deleted from it.
  const joined = hasAllRulesOf(theirs, shared, me) ? null : joinShared(theirs, shared, me, now);
  if (joined) return { shared: joined, isJoined: true };
  if (LATER.every((name) => read.output[name] === theirs[name])) {
    return { shared: theirs, isJoined: false };
  }
  const changedAt = Math.max(now, theirs.changedAt + 1);
  return { shared: { ...theirs, changedAt }, isJoined: true };
}
