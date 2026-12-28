import { joinShared, type Shared, SharedSchema } from "@layby/shared";
import { isNewer, type SharedCopy } from "@layby/shared/protocol";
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
  const read = v.safeParse(SharedSchema, copy.value);
  if (!read.success) return null;
  const theirs = read.output;
  if (!isNewer({ changedAt: theirs.changedAt, value: theirs }, copyOf(shared, me))) return null;

  // Not just whether it lists me: rules I only received would then join every later value, and
  // bring back what was deleted from it.
  const isAllThere = (shared.members ?? [me]).every((id) => theirs.members?.includes(id));
  const joined = isAllThere ? null : joinShared(theirs, shared, me, now);
  return { shared: joined ?? theirs, isJoined: joined !== null };
}
