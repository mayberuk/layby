import type { SharedCopy } from "./messages";

// Version 1 drops these when it saves, so a copy without one never takes it from a copy with it.
const LATER = ["closesUnused", "closesDuplicates", "otherLink", "snooze"];

// A string is never spread: the largest values here are megabytes long.
const fields = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null ? { ...value } : {};

function choicesIn(value: unknown): string[] {
  const all = fields(value);
  return LATER.filter((name) => all[name] !== undefined);
}

export function isNewer(theirs: SharedCopy, mine: SharedCopy | null): boolean {
  if (mine === null) return true;
  if (theirs.changedAt !== mine.changedAt) return theirs.changedAt > mine.changedAt;
  const more = choicesIn(theirs.value).length - choicesIn(mine.value).length;
  return more ? more > 0 : JSON.stringify(theirs.value) > JSON.stringify(mine.value);
}

/** The newer copy, with the choices only the other one has. */
export function merged(copy: SharedCopy, other: SharedCopy | null): SharedCopy {
  if (other === null) return copy;
  const [newer, older] = isNewer(copy, other) ? [copy, other] : [other, copy];
  const has = choicesIn(newer.value);
  const missing = choicesIn(older.value).filter((name) => !has.includes(name));
  if (!missing.length) return newer;
  const theirs = fields(older.value);
  const kept = Object.fromEntries(missing.map((name) => [name, theirs[name]]));
  return { ...newer, value: { ...fields(newer.value), ...kept } };
}
