import * as v from "valibot";

export const HELPER_NAME = "layby.helper";
export const PROTOCOL = 1;
export const MARK_KEY = "helper.mark";

const Id = v.pipe(v.string(), v.uuid());
const Name = v.pipe(v.string(), v.minLength(1), v.maxLength(100));

export const SharedCopySchema = v.object({
  changedAt: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  value: v.unknown(),
});
const ProfileSchema = v.object({ id: Id, name: Name });
const OtherProfileSchema = v.object({ id: Id, name: Name, here: v.boolean() });
const ExpectedSchema = v.object({ requestId: Id, from: Id, url: v.string() });
const ResultSchema = v.picklist([
  "done",
  "refused",
  "no-such-profile",
  "cannot-start",
  "no-answer",
]);

export const ToHelperSchema = v.variant("type", [
  v.object({
    type: v.literal("hello"),
    protocol: v.number(),
    profile: ProfileSchema,
    mark: Id,
    shared: v.nullable(SharedCopySchema),
  }),
  v.object({ type: v.literal("rename"), name: Name }),
  v.object({ type: v.literal("share"), shared: SharedCopySchema }),
  v.object({ type: v.literal("open"), requestId: Id, to: Id, url: v.string() }),
  v.object({ type: v.literal("answer"), requestId: Id, result: v.picklist(["done", "refused"]) }),
]);

export const FromHelperSchema = v.variant("type", [
  v.object({
    type: v.literal("welcome"),
    protocol: v.number(),
    others: v.array(OtherProfileSchema),
    shared: v.nullable(SharedCopySchema),
    expect: v.array(ExpectedSchema),
  }),
  v.object({ type: v.literal("wrong-version"), protocol: v.number() }),
  v.object({ type: v.literal("others"), others: v.array(OtherProfileSchema) }),
  v.object({ type: v.literal("share"), shared: SharedCopySchema }),
  v.object({ type: v.literal("open"), requestId: Id, from: Id, url: v.string() }),
  v.object({ type: v.literal("expect"), requestId: Id, from: Id, url: v.string() }),
  v.object({ type: v.literal("answer"), requestId: Id, result: ResultSchema }),
]);

export type SharedCopy = v.InferOutput<typeof SharedCopySchema>;
export type Profile = v.InferOutput<typeof ProfileSchema>;
export type OtherProfile = v.InferOutput<typeof OtherProfileSchema>;
export type Expected = v.InferOutput<typeof ExpectedSchema>;
export type Result = v.InferOutput<typeof ResultSchema>;
export type ToHelper = v.InferOutput<typeof ToHelperSchema>;
export type FromHelper = v.InferOutput<typeof FromHelperSchema>;

export function readToHelper(raw: unknown): ToHelper | null {
  try {
    const parsed = v.safeParse(ToHelperSchema, raw);
    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
}

export function readFromHelper(raw: unknown): FromHelper | null {
  try {
    const parsed = v.safeParse(FromHelperSchema, raw);
    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
}
