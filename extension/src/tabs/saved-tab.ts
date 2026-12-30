import { SharedSchema } from "@layby/shared";
import * as v from "valibot";

export const GroupSchema = v.object({
  id: v.number(),
  title: v.string(),
  color: v.string(),
  collapsed: v.boolean(),
});

export const WhySchema = v.variant("kind", [
  v.object({ kind: v.literal("person") }),
  v.object({ kind: v.literal("quit") }),
  v.object({ kind: v.literal("unused"), ms: v.number() }),
  v.object({
    kind: v.literal("duplicate"),
    closedUrl: v.optional(v.string()),
    automatic: v.optional(v.literal(true)),
  }),
  /** The other profile's id, and its name then. */
  v.object({ kind: v.literal("moved"), to: v.string(), name: v.string() }),
]);

export const LeavingSchema = v.variant("to", [
  v.object({ to: v.literal("closed"), why: WhySchema, closedAt: v.number() }),
  v.object({ to: v.literal("snoozed"), until: v.number() }),
]);

const common = {
  key: v.string(),
  version: v.literal(1),
  url: v.string(),
  title: v.string(),
  windowId: v.number(),
  index: v.number(),
  pinned: v.boolean(),
  group: v.nullable(GroupSchema),
  active: v.optional(v.boolean(), false),
  openedAt: v.number(),
  lastUsed: v.number(),
  kept: v.optional(v.boolean(), false),
  pinnedBy: v.optional(v.nullable(v.picklist(["person", "rule"])), null),
  movedByHand: v.optional(v.boolean(), false),
  dormant: v.optional(v.boolean(), false),
  fromApp: v.optional(v.boolean(), false),
  askedForCopy: v.optional(v.boolean(), false),
  audible: v.optional(v.boolean(), false),
  /**
   * The name of the group Layby put it in, or its opener when a link opened it there. Without this,
   * the group is the person's, and Layby leaves the tab in it.
   */
  putIn: v.optional(v.string()),
  /** The id of the rules' group it joined through a link. */
  joined: v.optional(v.nullable(v.string()), null),
  /**
   * The id of the Dormant group Layby put it in, or "new" until Chrome has made that group. No
   * other group is Layby's, whatever its name. Dropped when the person moves the tab.
   */
  parkedIn: v.optional(v.union([v.number(), v.literal("new")])),
  /** When it came back from a snooze, until the person looks at it. */
  backAt: v.optional(v.nullable(v.number()), null),
};

/** A link from another app that nothing has been decided about yet. */
export const ArrivalSchema = v.object({
  /** The address that was clicked, before redirects. */
  asked: v.string(),
  at: v.number(),
});

const QuestionSchema = v.object({
  kind: v.picklist(["wrong", "moved", "rule-saved", "open-already"]),
  url: v.string(),
  /** Chrome's id of the committed page, which survives changes to its address. */
  documentId: v.optional(v.string()),
  /** The address that was clicked. A "moved" question lacks it until its page has started. */
  asked: v.optional(v.string()),
  at: v.number(),
  /** The profile "wrong" offers first. */
  to: v.optional(v.string()),
  /** The id of the rule that was saved. */
  rule: v.optional(v.string()),
  /** Its card has been on the page. */
  shown: v.optional(v.boolean()),
  /** The browser unloaded its page, so the next load is the same visit under a new document id. */
  unloaded: v.optional(v.boolean()),
});

export const OpenTabSchema = v.object({
  ...common,
  state: v.literal("open"),
  tabId: v.number(),
  leaving: v.optional(v.nullable(LeavingSchema), null),
  /** Layby is about to move this tab, so the move isn't the person's. */
  moving: v.optional(v.boolean(), false),
  /** A link opened it in a group of Layby's, and the rules haven't settled whether it joins. */
  linked: v.optional(v.boolean()),
  /** Chrome refused to unload it, so automatic closing waits until then. */
  notBefore: v.optional(v.nullable(v.number()), null),
  arrival: v.optional(ArrivalSchema),
  /** The address another app asked for, noted before a redirect while link handling is off. */
  clicked: v.optional(v.string()),
  waiting: v.optional(
    v.object({
      at: v.number(),
      url: v.string(),
      why: v.picklist(["text", "unknown"]),
    }),
  ),
  question: v.optional(QuestionSchema),
  openingCopy: v.optional(v.literal(true)),
  /** Another profile was asked to open it. */
  sending: v.optional(v.object({ to: v.string(), at: v.number() })),
});

export const ClosedTabSchema = v.pipe(
  v.object({
    ...common,
    state: v.literal("closed"),
    closedAt: v.number(),
    why: WhySchema,
    reopening: v.optional(v.number()),
  }),
  v.transform((tab) => {
    if (tab.why.kind !== "duplicate" || tab.why.closedUrl === undefined) return tab;
    return { ...tab, url: tab.why.closedUrl, why: { kind: "duplicate" as const } };
  }),
);

export const SnoozedTabSchema = v.object({
  ...common,
  state: v.literal("snoozed"),
  snoozedAt: v.number(),
  until: v.number(),
  reopening: v.optional(v.number()),
});

export const SavedTabSchema = v.variant("state", [
  OpenTabSchema,
  ClosedTabSchema,
  SnoozedTabSchema,
]);

export type Group = v.InferOutput<typeof GroupSchema>;
export type Why = v.InferOutput<typeof WhySchema>;
export type Leaving = v.InferOutput<typeof LeavingSchema>;
export type OpenTab = v.InferOutput<typeof OpenTabSchema>;
export type ClosedTab = v.InferOutput<typeof ClosedTabSchema>;
export type SnoozedTab = v.InferOutput<typeof SnoozedTabSchema>;
export type SavedTab = v.InferOutput<typeof SavedTabSchema>;

export const UndoSchema = v.object({
  id: v.string(),
  madeAt: v.number(),
  before: v.array(SavedTabSchema),
  // A Close all snapshot is saved before any removals, so it can include tabs that stayed open.
  onlyClosed: v.optional(v.literal(true)),
  /** The shared settings from before an edit. */
  shared: v.optional(SharedSchema),
  prefs: v.optional(
    v.object({ ask: v.picklist(["card", "icon", "never"]), findable: v.boolean() }),
  ),
});

export type Undo = v.InferOutput<typeof UndoSchema>;
export type RestoredPrefs = NonNullable<Undo["prefs"]>;

export function wasClosedAsDuplicate(why: Why): boolean {
  return why.kind === "duplicate" && why.automatic === true;
}

export function readSavedTab(raw: unknown): SavedTab | null {
  try {
    const result = v.safeParse(SavedTabSchema, raw);
    return result.success ? result.output : null;
  } catch {
    return null;
  }
}
