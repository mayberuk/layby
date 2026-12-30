import {
  LIMITS,
  type Condition,
  type Rule,
  type RuleGroup,
  type Shared,
  type Then,
} from "../settings";
import { SNOOZE_TIMES, type SnoozeTimes } from "../snooze/snooze";
import { shownAddress } from "./address";

export type Edit =
  /** `group` is a new one the rule uses. A rule with an unknown id goes to the top. */
  | { type: "save-rule"; rule: Rule; group?: RuleGroup }
  | { type: "delete-rule"; id: string }
  /** Moves past the next rule of the same kind. */
  | { type: "move-rule"; id: string; by: -1 | 1 }
  /** `id` is the new rule's. */
  | { type: "pin-site"; id: string; site: string }
  /** Joins two groups when the name is taken. */
  | { type: "rename-group"; id: string; name: string }
  | { type: "order"; order: string[] }
  /** Puts one chip of the order before another, or last for null. */
  | { type: "move-chip"; id: string; before: string | null }
  /** A limit left out stays as it is. */
  | { type: "limits"; dormantAfter?: number | null; closeAfter?: number | null }
  | { type: "links-join"; on: boolean }
  /** A switch left out stays as it is. */
  | { type: "switches"; closesUnused?: boolean; closesDuplicates?: boolean }
  /** Null means the profile used last. */
  | { type: "other-link"; profile: string | null }
  | { type: "snooze-times"; times: Partial<SnoozeTimes> }
  /** Everything a saved file holds. */
  | { type: "restore"; shared: Shared }
  /** Several edits that are one change, so one undo puts all of them back. */
  | { type: "batch"; edits: Edit[] };

/** No condition with a value, or nothing to do. */
export function isEmptyRule(rule: Rule): boolean {
  return (
    rule.conditions.every((condition) => !condition.value.trim()) ||
    Object.values(rule.then).every((action) => action === undefined)
  );
}

/** Address parts with a number, and a query that follows a slash, become `*`. */
export function patternFrom(url: string): Condition {
  const example = shownAddress(url);
  const value = example
    .split("/")
    .map((part, i) => (i > 0 && (/\d/.test(part) || part.startsWith("?")) ? "*" : part))
    .join("/");
  return { look: "address", value, example };
}

// Layby's own group has this name, with a count after it.
const isTakenByLayby = (name: string) => /^Dormant( \d+)?$/.test(name);

function tidyRule(rule: Rule, groups: Set<string>): Rule {
  const then: Then = { ...rule.then };
  if (then.group !== undefined && !groups.has(then.group)) delete then.group;
  if (!then.pin) return { ...rule, then };
  const { pin, profile } = then;
  return { ...rule, then: profile === undefined ? { pin } : { pin, profile } };
}

function tidyOrder(order: string[], groups: string[]): string[] {
  const known = new Set([...groups, "other", "dormant"]);
  const tidied = [...new Set(order)].filter((id) => known.has(id));
  if (!tidied.includes("other")) tidied.push("other");
  const missing = groups.filter((id) => !tidied.includes(id));
  tidied.splice(tidied.indexOf("other"), 0, ...missing);
  if (!tidied.includes("dormant")) tidied.push("dormant");
  return tidied;
}

export function tidy(shared: Shared): Shared {
  const groups = shared.groups.map((group) => group.id);
  const { dormantAfter, closeAfter } = shared;
  const tooSoon = dormantAfter !== null && closeAfter !== null && closeAfter <= dormantAfter;
  return {
    ...shared,
    rules: shared.rules.map((rule) => tidyRule(rule, new Set(groups))),
    order: tidyOrder(shared.order, groups),
    closeAfter: tooSoon ? (LIMITS.find((limit) => limit > dormantAfter) ?? null) : closeAfter,
  };
}

function saveRule(shared: Shared, rule: Rule, group?: RuleGroup): Shared {
  let saved = rule;
  let groups = shared.groups;
  if (group && rule.then.group === group.id && !groups.some(({ id }) => id === group.id)) {
    const name = group.name.trim();
    if (!name || isTakenByLayby(name)) return shared;
    const taken = groups.find((other) => other.name.trim() === name);
    if (taken) saved = { ...rule, then: { ...rule.then, group: taken.id } };
    else groups = [...groups, { ...group, name }];
  }
  if (isEmptyRule(tidyRule(saved, new Set(groups.map(({ id }) => id))))) return shared;
  const known = shared.rules.some(({ id }) => id === saved.id);
  const rules = known
    ? shared.rules.map((other) => (other.id === saved.id ? saved : other))
    : [saved, ...shared.rules];
  return { ...shared, groups, rules };
}

function moveRule(shared: Shared, id: string, by: -1 | 1): Shared {
  const from = shared.rules.findIndex((rule) => rule.id === id);
  const rule = shared.rules[from];
  if (!rule) return shared;
  let to = from + by;
  while (shared.rules[to] && shared.rules[to]?.when !== rule.when) to += by;
  if (!shared.rules[to]) return shared;
  return { ...shared, rules: shared.rules.toSpliced(from, 1).toSpliced(to, 0, rule) };
}

function renameGroup(shared: Shared, id: string, to: string): Shared {
  const name = to.trim();
  const group = shared.groups.find((other) => other.id === id);
  if (!group || !name || isTakenByLayby(name)) return shared;
  const taken = shared.groups.find((other) => other !== group && other.name.trim() === name);
  if (!taken) {
    const groups = shared.groups.map((other) => (other === group ? { ...group, name } : other));
    return { ...shared, groups };
  }
  return {
    ...shared,
    rules: shared.rules.map((rule) =>
      rule.then.group === id ? { ...rule, then: { ...rule.then, group: taken.id } } : rule,
    ),
    groups: shared.groups.filter((other) => other !== group),
    order: shared.order.filter((other) => other !== id),
  };
}

function moveChip(shared: Shared, id: string, before: string | null): Shared {
  if (!shared.order.includes(id) || id === before) return shared;
  const rest = shared.order.filter((other) => other !== id);
  const to = before === null ? rest.length : rest.indexOf(before);
  return to < 0 ? shared : { ...shared, order: rest.toSpliced(to, 0, id) };
}

function change(shared: Shared, edit: Edit): Shared {
  switch (edit.type) {
    case "save-rule":
      return saveRule(shared, edit.rule, edit.group);
    case "delete-rule":
      return { ...shared, rules: shared.rules.filter((rule) => rule.id !== edit.id) };
    case "move-rule":
      return moveRule(shared, edit.id, edit.by);
    case "pin-site":
      return saveRule(shared, {
        id: edit.id,
        when: "tab",
        any: false,
        conditions: [{ look: "site", value: edit.site }],
        then: { pin: true },
      });
    case "rename-group":
      return renameGroup(shared, edit.id, edit.name);
    case "order":
      return { ...shared, order: edit.order };
    case "move-chip":
      return moveChip(shared, edit.id, edit.before);
    case "limits": {
      const { dormantAfter = shared.dormantAfter, closeAfter = shared.closeAfter } = edit;
      return { ...shared, dormantAfter, closeAfter };
    }
    case "links-join":
      return { ...shared, linksJoinGroup: edit.on };
    case "switches": {
      const { closesUnused, closesDuplicates } = edit;
      // Absent means on, so only "off" is stored.
      const next = { ...shared };
      if (closesUnused !== undefined) next.closesUnused = closesUnused ? undefined : false;
      if (closesDuplicates !== undefined) {
        next.closesDuplicates = closesDuplicates ? undefined : false;
      }
      return next;
    }
    case "other-link":
      return { ...shared, otherLink: edit.profile ?? undefined };
    case "snooze-times":
      return { ...shared, snooze: { ...SNOOZE_TIMES, ...shared.snooze, ...edit.times } };
    case "restore": {
      // Which profiles are in the rules is about this computer, not the file.
      const { members, copies, changedAt } = shared;
      return { ...edit.shared, members, copies, changedAt };
    }
    case "batch":
      return edit.edits.reduce(change, shared);
  }
}

// Key order doesn't count, and a key holding undefined is the same as no key.
export function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || !a || !b) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return Object.keys({ ...left, ...right }).every((key) => same(left[key], right[key]));
}

/** A tidy copy with a later `changedAt`, or the same object when nothing changes. */
export function applyEdit(shared: Shared, edit: Edit, now: number): Shared {
  const changed = change(shared, edit);
  if (changed === shared) return shared;
  const next = tidy(changed);
  if (same(next, shared)) return shared;
  // Another computer's clock may run ahead, and the later value wins.
  return { ...next, changedAt: Math.max(now, shared.changedAt + 1) };
}
