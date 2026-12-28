import * as v from "valibot";
import type { FromHelper } from "./messages";

// Three UTF-8 bytes per code unit leaves room for the envelope and escaped slice boundaries.
const PART_LENGTH = 300_000;

const PartSchema = v.object({
  type: v.literal("part"),
  id: v.number(),
  index: v.number(),
  count: v.number(),
  text: v.string(),
});

export function inParts(message: FromHelper, id: number): unknown[] {
  const text = JSON.stringify(message);
  if (text.length <= PART_LENGTH) return [message];

  const count = Math.ceil(text.length / PART_LENGTH);
  return Array.from({ length: count }, (_, index) => ({
    type: "part",
    id,
    index,
    count,
    text: text.slice(index * PART_LENGTH, (index + 1) * PART_LENGTH),
  }));
}

/** Returns null for incomplete or discarded part sequences. */
export function createJoiner(): (raw: unknown) => unknown {
  let current: { id: number; count: number; texts: string[] | null } | undefined;
  return (raw) => {
    const parsed = v.safeParse(PartSchema, raw);
    if (!parsed.success) return raw;

    const { id, index, count, text } = parsed.output;
    if (current?.id !== id) current = { id, count, texts: [] };
    const { texts } = current;
    if (texts === null) return null;
    if (
      count !== current.count ||
      !Number.isSafeInteger(count) ||
      index !== texts.length ||
      index >= count
    ) {
      current.texts = null;
      return null;
    }

    texts.push(text);
    if (texts.length < count) return null;

    current.texts = null;
    try {
      return JSON.parse(texts.join(""));
    } catch {
      return null;
    }
  };
}
