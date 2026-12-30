import * as v from "valibot";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** In milliseconds. */
export const LIMITS = [20 * 60_000, 2 * HOUR, 12 * HOUR, DAY, 3 * DAY, 14 * DAY] as const;
/** Grey is left out, because Chrome's grey marks Layby's Dormant group. */
export const COLORS = [
  "orange",
  "purple",
  "blue",
  "pink",
  "green",
  "yellow",
  "red",
  "cyan",
] as const;

export const ConditionSchema = v.object({
  look: v.picklist(["site", "address", "title", "address-regex", "title-regex"]),
  value: v.string(),
  /** The address the value was made from, so the editor can show its parts. */
  example: v.optional(v.string()),
});

export const ThenSchema = v.object({
  /** A group's id. */
  group: v.optional(v.string()),
  pin: v.optional(v.literal(true)),
  place: v.optional(v.picklist(["start", "end"])),
  /** Milliseconds, and null means never. */
  close: v.optional(v.nullable(v.number())),
  /** Link rules only. */
  profile: v.optional(v.string()),
});

export const RuleSchema = v.object({
  id: v.string(),
  when: v.optional(v.picklist(["tab", "link"]), "tab"),
  /** True joins the conditions with "or". */
  any: v.boolean(),
  conditions: v.array(ConditionSchema),
  then: ThenSchema,
});

export const RuleGroupSchema = v.object({
  id: v.string(),
  name: v.string(),
  color: v.picklist(COLORS),
});

export const SharedSchema = v.object({
  /** 0 until the first edit. */
  changedAt: v.number(),
  /** Highest first, both kinds in one list. */
  rules: v.array(RuleSchema),
  groups: v.array(RuleGroupSchema),
  /** Group ids, plus "other" and "dormant". */
  order: v.array(v.string()),
  dormantAfter: v.nullable(v.number()),
  closeAfter: v.nullable(v.number()),
  linksJoinGroup: v.boolean(),
  /** Absent means yes. False stops tabs going dormant and closing. */
  closesUnused: v.optional(v.boolean()),
  /** Absent means yes. */
  closesDuplicates: v.optional(v.boolean()),
  /** The profile that links no rule covers open in. Null or absent means the one used last. */
  otherLink: v.optional(v.nullable(v.string())),
  /** Hours of the day. Absent means 9, 14, 18 and 20. */
  snooze: v.optional(
    v.object({
      morning: v.number(),
      afternoon: v.number(),
      evening: v.number(),
      tonight: v.number(),
    }),
  ),
  /** The ids of the profiles whose rules are in this value. */
  members: v.optional(v.array(v.string())),
  /** Profiles whose rules came from another's copy, with that copy's `changedAt`. */
  copies: v.optional(v.record(v.string(), v.number())),
});

export type Condition = v.InferOutput<typeof ConditionSchema>;
export type Then = v.InferOutput<typeof ThenSchema>;
export type Rule = v.InferOutput<typeof RuleSchema>;
export type RuleGroup = v.InferOutput<typeof RuleGroupSchema>;
export type Shared = v.InferOutput<typeof SharedSchema>;

export function newShared(): Shared {
  return {
    changedAt: 0,
    rules: [],
    groups: [],
    order: ["other", "dormant"],
    dormantAfter: 12 * HOUR,
    closeAfter: 3 * DAY,
    linksJoinGroup: false,
  };
}

export const SettingsSchema = v.object({
  version: v.literal(1),
  installedAt: v.number(),
  shared: v.optional(SharedSchema, newShared),
  profileId: v.optional(v.string()),
  linksOn: v.optional(v.boolean()),
  /** Where "Wrong profile?" is asked. Absent means on the page. */
  ask: v.optional(v.picklist(["card", "icon", "never"])),
  /** Absent means yes. False keeps this profile's tabs out of other profiles' searches. */
  findable: v.optional(v.boolean()),
});

export type Settings = v.InferOutput<typeof SettingsSchema>;

export function newSettings(now: number): Settings {
  return { version: 1, installedAt: now, shared: newShared() };
}
