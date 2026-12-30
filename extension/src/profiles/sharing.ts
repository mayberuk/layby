import { hasAllRulesOf, joinShared, type Shared, SharedSchema } from "@layby/shared";
import { isNewer, merged, type SharedCopy } from "@layby/shared/protocol";
import * as v from "valibot";

/** What this profile sends of its rules, or null before the first edit. */
export function copyOf(shared: Shared, me: string): SharedCopy | null {
  if (shared.changedAt === 0) return null;
  // Rules without members were made here, before they were ever shared.
  const value = shared.members ? shared : { ...shared, members: [me] };
  return { changedAt: shared.changedAt, value };
}

/** What to save when a value arrives, or null to keep what's here. A joined one is sent back. */
export function arriving(
  copy: SharedCopy,
  shared: Shared,
  me: string,
  now: number,
): { shared: Shared; isJoined: boolean } | null {
  const mine = copyOf(shared, me);
  const next = merged(copy, mine);
  if (!isNewer(next, mine)) return null;
  const read = v.safeParse(SharedSchema, next.value);
  if (!read.success) return null;
  const theirs = read.output;

  // Not just whether it lists me: rules I only received would then join every later value, and
  // bring back what was deleted from it.
  const joined = hasAllRulesOf(theirs, shared, me) ? null : joinShared(theirs, shared, me, now);
  return { shared: joined ?? theirs, isJoined: joined !== null };
}
