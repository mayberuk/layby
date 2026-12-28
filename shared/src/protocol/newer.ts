import type { SharedCopy } from "./messages";

export function isNewer(theirs: SharedCopy, mine: SharedCopy | null): boolean {
  if (mine === null) return true;
  if (theirs.changedAt !== mine.changedAt) return theirs.changedAt > mine.changedAt;
  return JSON.stringify(theirs.value) > JSON.stringify(mine.value);
}
