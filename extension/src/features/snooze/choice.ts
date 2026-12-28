import { firstSquare, parseSnooze } from "@layby/shared";

export type Choice = { text: string } | { square: Date };

export function firstChoice(now: Date): Choice {
  return { square: firstSquare(now) };
}

export function typed(text: string): Choice {
  return { text };
}

export function pressed(square: Date): Choice {
  return { square };
}

/** Null when there is no time to snooze until. */
export function chosenTime(choice: Choice, now: Date): Date | null {
  if ("text" in choice) return parseSnooze(choice.text, now);
  return choice.square > now ? choice.square : null;
}
