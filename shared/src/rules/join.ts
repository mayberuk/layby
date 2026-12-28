import type { Rule, Shared } from "../settings";
import { same, tidy } from "./edit";

// The example only shows the editor where a value came from, so it isn't part of what a rule does.
function sameRule(a: Rule, b: Rule): boolean {
  const does = ({ when, any, conditions, then }: Rule) => ({
    when,
    any,
    conditions: conditions.map(({ look, value }) => ({ look, value })),
    then,
  });
  return same(does(a), does(b));
}

/** `theirs` with my rules below, or null when `mine` was never edited or is already in it. */
export function joinShared(theirs: Shared, mine: Shared, me: string, now: number): Shared | null {
  if (mine.changedAt === 0 || theirs.members?.includes(me)) return null;

  const groups = [...theirs.groups];
  const became = new Map<string, string>();
  for (const group of mine.groups) {
    // By id too: one profile may have renamed a group both still have.
    const twin =
      groups.find((other) => other.name.trim() === group.name.trim()) ??
      groups.find((other) => other.id === group.id);
    if (twin) became.set(group.id, twin.id);
    else groups.push(group);
  }

  const rules = [...theirs.rules];
  for (const rule of mine.rules) {
    const group = became.get(rule.then.group ?? "");
    const moved = group === undefined ? rule : { ...rule, then: { ...rule.then, group } };
    if (rules.some((other) => sameRule(other, moved))) continue;
    // Editing and deleting go by id, so a changed copy of their rule can't share it.
    let { id } = moved;
    while (rules.some((other) => other.id === id)) id = `${id}-${me}`;
    rules.push({ ...moved, id });
  }

  const members = [...new Set([...(theirs.members ?? []), ...(mine.members ?? []), me])];
  const changedAt = Math.max(now, theirs.changedAt + 1, mine.changedAt + 1);
  return { ...tidy({ ...theirs, groups, rules }), members, changedAt };
}
