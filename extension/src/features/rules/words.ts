import type { Condition } from "@layby/shared";
import type { OtherName } from "../../tabs/messages";

export const CONDITION_WORDS: Record<Condition["look"], { words: string; placeholder: string }> = {
  site: { words: "site is", placeholder: "docs.example.com" },
  address: { words: "address is like", placeholder: "example.com/docs/*" },
  title: { words: "title contains", placeholder: "invoice" },
  "address-regex": { words: "address matches regex", placeholder: "pay/\\d+" },
  "title-regex": { words: "title matches regex", placeholder: "PAY-\\d+" },
};

const MINUTE = 60_000;
const UNITS = [
  ["week", 7 * 24 * 60 * MINUTE],
  ["day", 24 * 60 * MINUTE],
  ["hour", 60 * MINUTE],
  ["minute", MINUTE],
] as const;

function lasting(ms: number): string {
  const [unit, size] = UNITS.find(([, size]) => ms % size === 0) ?? (["minute", MINUTE] as const);
  const count = Math.round(ms / size);
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

/** `choose` is the editor's wording, and `says` is the rule's sentence. */
export const ACTION_WORDS = {
  group: { choose: "put it in the group" },
  pin: { choose: "pin it", says: "pinned" },
  place: { choose: "place it at the", says: "at the" },
  close: { choose: "close it after", says: "closes after", length: lasting },
  keep: { choose: "never close it", says: "never closes" },
  profile: { choose: "open it in the profile", says: "opens in" },
};

export const GONE_PROFILE = "a profile that's gone";

export function profileOptions(profiles: OtherName[]) {
  return profiles.map(({ id, name }) => ({ value: id, text: name }));
}
