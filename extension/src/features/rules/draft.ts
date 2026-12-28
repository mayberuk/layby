import {
  COLORS,
  patternFrom,
  same,
  type Condition,
  type Rule,
  type RuleGroup,
  type Then,
} from "@layby/shared";
import type { ACTION_WORDS } from "./words";

/** `group` is one being made and `renamed` have new names. Neither is saved until the rule is. */
export type Draft = { rule: Rule; group?: RuleGroup; renamed?: RuleGroup[]; isNew: boolean };

type Action = keyof typeof ACTION_WORDS;

const THREE_DAYS = 3 * 24 * 60 * 60_000;

const withRule = (draft: Draft, rule: Partial<Rule>): Draft => ({
  ...draft,
  rule: { ...draft.rule, ...rule },
});

/** Whether saving `draft` could only put back what its rule was when opened. */
export function isUntouched(draft: Draft, opened: Draft, groups: RuleGroup[]): boolean {
  const isNamed = ({ id, name }: RuleGroup) =>
    groups.some((group) => group.id === id && group.name === name);
  return (
    !draft.isNew &&
    !draft.group &&
    same(draft.rule, opened.rule) &&
    (draft.renamed ?? []).every(isNamed)
  );
}

export function addCondition(draft: Draft): Draft {
  const look = draft.rule.when === "link" ? "site" : "title";
  return withRule(draft, { conditions: [...draft.rule.conditions, { look, value: "" }] });
}

export function changeCondition(draft: Draft, index: number, change: Partial<Condition>): Draft {
  return withRule(draft, {
    conditions: draft.rule.conditions.map((condition, i) =>
      i === index ? { ...condition, ...change } : condition,
    ),
  });
}

export function removeCondition(draft: Draft, index: number): Draft {
  return withRule(draft, { conditions: draft.rule.conditions.filter((_, i) => i !== index) });
}

/** A link rule can't look at the title. */
function withoutTitle(condition: Condition): Condition {
  if (condition.look === "title") return { ...condition, look: "address" };
  if (condition.look === "title-regex") return { ...condition, look: "address-regex" };
  return condition;
}

export function changeKind(draft: Draft, when: Rule["when"], firstProfile?: string): Draft {
  if (draft.rule.when === when) return draft;
  if (when === "tab") return withRule(removeAction(draft, "profile"), { when });
  if (firstProfile === undefined) return draft;
  const { conditions, then } = draft.rule;
  return withRule(draft, {
    when,
    conditions: conditions.map(withoutTitle),
    then: { ...then, profile: firstProfile },
  });
}

export function addAction(draft: Draft, action: Action, firstProfile?: string): Draft {
  const { then, when } = draft.rule;
  if (action === "profile") {
    if (when !== "link" || firstProfile === undefined) return draft;
    return changeAction(draft, { profile: firstProfile });
  }
  if (action === "pin") {
    // A pinned tab sits outside groups and never closes. Only the profile still applies.
    const { profile } = then;
    const pinned: Then = profile === undefined ? { pin: true } : { pin: true, profile };
    const { group: _, ...kept } = draft;
    return { ...kept, rule: { ...draft.rule, then: pinned } };
  }
  const added: Then =
    action === "group"
      ? { group: "" }
      : action === "place"
        ? { place: "end" }
        : { close: action === "keep" ? null : THREE_DAYS };
  return withRule(draft, { then: { ...then, ...added } });
}

export function changeAction(
  draft: Draft,
  change: Pick<Then, "place" | "close" | "profile">,
): Draft {
  return withRule(draft, { then: { ...draft.rule.then, ...change } });
}

export function removeAction(draft: Draft, action: Action): Draft {
  const then = { ...draft.rule.then };
  delete then[action === "keep" ? "close" : action];
  const next = withRule(draft, { then });
  if (action === "group") delete next.group;
  return next;
}

/** The actions that can still be added. */
export function openActions({ when, then }: Rule, canChooseProfile = false): Action[] {
  const open: Action[] = [];
  if (canChooseProfile && when === "link" && then.profile === undefined) open.push("profile");
  if (then.pin) return open;
  if (then.group === undefined) open.push("group");
  open.push("pin");
  if (then.place === undefined) open.push("place");
  if (then.close === undefined) open.push("close", "keep");
  return open;
}

/** Null when the address no longer lines up with its example, so it has to be typed. */
export function partsOf({
  look,
  value,
  example,
}: Condition): { text: string; any: boolean }[] | null {
  if (look !== "address" || !example) return null;
  const parts = value.split("/");
  const were = example.split("/");
  const linedUp =
    parts.length === were.length && parts.every((part, i) => part === "*" || part === were[i]);
  return linedUp ? were.map((text, i) => ({ text, any: parts[i] === "*" })) : null;
}

export function togglePart(draft: Draft, index: number, part: number): Draft {
  const condition = draft.rule.conditions[index];
  if (!condition || !partsOf(condition)) return draft;
  const value = condition.value.split("/");
  value[part] = value[part] === "*" ? condition.example!.split("/")[part]! : "*";
  return changeCondition(draft, index, { value: value.join("/") });
}

export function draftFromTab(url: string, id: string): Draft {
  return {
    isNew: true,
    rule: {
      id,
      when: "tab",
      any: false,
      conditions: [patternFrom(url)],
      then: { group: "", close: THREE_DAYS },
    },
  };
}

export function blankDraft(id: string, profile?: string): Draft {
  return {
    isNew: true,
    rule: {
      id,
      when: profile === undefined ? "tab" : "link",
      any: false,
      conditions: [{ look: "site", value: "" }],
      then: profile === undefined ? { group: "" } : { profile },
    },
  };
}

/** An id that none of `groups` has starts a new group, in the first colour not in use. */
export function chooseGroup(draft: Draft, id: string, groups: RuleGroup[]): Draft {
  const { group: _, ...kept } = draft;
  const next: Draft = {
    ...kept,
    rule: { ...draft.rule, then: { ...draft.rule.then, group: id } },
  };
  if (groups.some((group) => group.id === id)) return next;
  const color =
    COLORS.find((color) => groups.every((group) => group.color !== color)) ??
    COLORS[groups.length % COLORS.length]!;
  return { ...next, group: { id, name: "", color } };
}

/** Names the group being made, or else the one being renamed that the rule uses. */
export function nameGroup(draft: Draft, name: string): Draft {
  const { group, renamed, rule } = draft;
  if (group) return { ...draft, group: { ...group, name } };
  if (!renamed?.some(({ id }) => id === rule.then.group)) return draft;
  return {
    ...draft,
    renamed: renamed.map((other) => (other.id === rule.then.group ? { ...other, name } : other)),
  };
}

/** Starts renaming the group the rule uses. */
export function renameGroup(draft: Draft, groups: RuleGroup[]): Draft {
  const group = groups.find(({ id }) => id === draft.rule.then.group);
  const renamed = draft.renamed ?? [];
  if (!group || renamed.some(({ id }) => id === group.id)) return draft;
  return { ...draft, renamed: [...renamed, { ...group }] };
}
