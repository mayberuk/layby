import {
  ReasonSchema,
  SharedCopySchema,
  ToHelperSchema,
  VersionSchema,
} from "@layby/shared/protocol";
import * as v from "valibot";

const [fromLayby] = ToHelperSchema.options;
const ProfileSchema = fromLayby.entries.profile;
const { id: Id, name: Name } = ProfileSchema.entries;
const { query } = ToHelperSchema.options[5].entries;
const { tabs } = ToHelperSchema.options[6].entries;
const { tab } = ToHelperSchema.options[7].entries;
// A helper left running from an older version sends none.
const reason = v.optional(ReasonSchema);

const PeerMessageSchema = v.variant("type", [
  v.object({
    type: v.literal("hello"),
    profile: ProfileSchema,
    shared: v.nullable(SharedCopySchema),
    version: v.optional(VersionSchema),
  }),
  v.object({ type: v.literal("greeted") }),
  v.object({ type: v.literal("rename"), name: Name }),
  v.object({ type: v.literal("share"), shared: SharedCopySchema }),
  v.object({ type: v.literal("open"), requestId: Id, from: Id, url: v.string(), reason }),
  v.object({ type: v.literal("expect"), requestId: Id, from: Id, url: v.string(), reason }),
  v.object({ type: v.literal("answer"), requestId: Id, result: v.picklist(["done", "refused"]) }),
  v.object({ type: v.literal("find"), requestId: Id, query }),
  v.object({ type: v.literal("found"), requestId: Id, tabs }),
  v.object({ type: v.literal("show"), requestId: Id, tab }),
]);

export type PeerMessage = v.InferOutput<typeof PeerMessageSchema>;

export function readPeerMessage(raw: unknown): PeerMessage | null {
  const parsed = v.safeParse(PeerMessageSchema, raw);
  return parsed.success ? parsed.output : null;
}
