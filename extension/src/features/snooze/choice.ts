import { firstSquare, parseSnooze, type SnoozeTimes } from "@layby/shared";

export type Choice = { text: string } | { square: Date };

export function firstChoice(now: Date, times?: SnoozeTimes): Choice {
  return { square: firstSquare(now, times) };
}

export function typed(text: string): Choice {
  return { text };
}

export function pressed(square: Date): Choice {
  return { square };
}

/** Null when there is no time to snooze until. */
export function chosenTime(choice: Choice, now: Date, times?: SnoozeTimes): Date | null {
  if ("text" in choice) return parseSnooze(choice.text, now, times);
  return choice.square > now ? choice.square : null;
}
