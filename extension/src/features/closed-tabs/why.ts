import type { Why } from "../../tabs/saved-tab";

const UNITS = [
  ["week", 7 * 24 * 60 * 60_000],
  ["day", 24 * 60 * 60_000],
  ["hour", 60 * 60_000],
] as const;

/** In the largest unit that gives a whole number, and otherwise in minutes. */
function duration(ms: number): string {
  const [unit, size] = UNITS.find(([, length]) => ms % length === 0) ?? ["minute", 60_000];
  const count = Math.round(ms / size);
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

export function whyClosed(why: Why): string {
  switch (why.kind) {
    case "person":
      return "Closed by you";
    case "quit":
      return "Open when Chrome quit";
    case "unused":
      return `Unused for ${duration(why.ms)}`;
    case "duplicate":
      return "Same address as another tab";
    case "moved":
      return `Moved to ${why.name}`;
  }
}
