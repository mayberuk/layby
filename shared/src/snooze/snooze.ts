export const SQUARES = { days: 7 } as const;

/** Hours of the day. */
export type SnoozeTimes = { morning: number; afternoon: number; evening: number; tonight: number };
export const SNOOZE_TIMES: SnoozeTimes = { morning: 9, afternoon: 14, evening: 18, tonight: 20 };

/** `day` counts from the grid's first day. */
export type Square = { day: number; hour: number; at: Date; past: boolean };

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WAIT = /^in +(\d+) *(m|mins?|minutes?|h|hours?|d|days?)$/;
const CLOCK = /^(\d{1,2})(?::(\d\d))? *(am|pm)?$/;
const MINUTES_IN = { m: 1, h: 60, d: 1440 };

// Built from the date's parts, because a day is not always 24 hours long.
function on(date: Date, daysLater: number, hour: number, minute = 0): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + daysLater, hour, minute);
}

function after(count: number, unit: keyof typeof MINUTES_IN, now: Date): Date | null {
  const minutes = count * MINUTES_IN[unit];
  if (count === 0 || minutes > 365 * MINUTES_IN.d) return null;
  if (unit !== "d") return new Date(now.getTime() + minutes * 60_000);
  const later = new Date(now);
  later.setDate(later.getDate() + count);
  return later;
}

function readClock(text: string, evening: boolean): [hour: number, minute: number] | null {
  const [, hours, minutes = "0", half] = CLOCK.exec(text) ?? [];
  const hour = Number(hours);
  const minute = Number(minutes);
  if (hours === undefined || minute > 59) return null;
  // "tonight 12" is the midnight that ends today, which hour 24 rolls over to.
  if (evening && hour === 12 && half !== "pm") return [24, minute];
  if (half) {
    if (hour < 1 || hour > 12) return null;
    return [(hour % 12) + (half === "pm" ? 12 : 0), minute];
  }
  if (hour > 23) return null;
  const afternoon = hour > 0 && (hour < 7 || (evening && hour < 12));
  return [afternoon ? hour + 12 : hour, minute];
}

function daysAhead(word: string, now: Date): number | null {
  if (word === "today" || word === "tonight") return 0;
  if (word === "tomorrow") return 1;
  const weekday = WEEKDAYS.findIndex((name) => name.toLowerCase().startsWith(word));
  if (word.length < 3 || weekday < 0) return null;
  return (weekday - now.getDay() + 7) % 7 || 7;
}

/** Null when the text can't be read, or its time has passed. */
export function parseSnooze(text: string, now: Date, times = SNOOZE_TIMES): Date | null {
  const typed = text.trim().toLowerCase();
  const [, count, unit] = WAIT.exec(typed) ?? [];
  if (unit) return after(Number(count), unit[0] as keyof typeof MINUTES_IN, now);

  const [, word = "", time = ""] = /^([a-z]*) *(.*)$/.exec(typed) ?? [];
  const clock = time ? readClock(time, word === "tonight") : null;
  if (time && !clock) return null;
  if (!word) {
    if (!clock) return null;
    const today = on(now, 0, ...clock);
    return today > now ? today : on(now, 1, ...clock);
  }
  const days = daysAhead(word, now);
  if (days === null) return null;
  const usual = word === "tonight" ? times.tonight : times.morning;
  const at = on(now, days, ...(clock ?? ([usual, 0] as const)));
  return at > now ? at : null;
}

/** A row for morning, afternoon and evening, each seven days from the first with a time to come. */
export function squares(now: Date, times = SNOOZE_TIMES): Square[] {
  const hours = [times.morning, times.afternoon, times.evening];
  const first = hours.some((hour) => on(now, 0, hour) > now) ? 0 : 1;
  return hours.flatMap((hour) =>
    Array.from({ length: SQUARES.days }, (_, day) => {
      const at = on(now, first + day, hour);
      return { day, hour, at, past: at <= now };
    }),
  );
}

/** Tomorrow morning. */
export function firstSquare(now: Date, times = SNOOZE_TIMES): Date {
  return on(now, 1, times.morning);
}

// Counted on UTC dates, which have no clock changes.
function calendarDays(from: Date, to: Date): number {
  const start = (date: Date) => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return (start(to) - start(from)) / 86_400_000;
}

function clockTime(at: Date): string {
  const minute = String(at.getMinutes()).padStart(2, "0");
  return `${at.getHours() % 12 || 12}:${minute} ${at.getHours() < 12 ? "am" : "pm"}`;
}

export function sayTime(at: Date, now: Date): string {
  const days = calendarDays(now, at);
  const weekday = WEEKDAYS[at.getDay()];
  const day =
    days === 0
      ? "today"
      : days === 1
        ? "tomorrow"
        : days < 7
          ? weekday
          : days < 14
            ? `next ${weekday}`
            : `${at.getDate()} ${MONTHS[at.getMonth()]}`;
  return `${day}, ${clockTime(at)}`;
}

/** A week from now is today's weekday, which would read as today, so it gets its date. */
export function sayStart(at: Date, now: Date): string {
  const date = `${MONTHS[at.getMonth()]!.slice(0, 3)} ${at.getDate()}`;
  return sayTime(at, now).replace(/^next (\w+), /, `$1, ${date}, `);
}

/** The short form of `sayTime`, for a row in a list. */
export function sayShortly(at: Date, now: Date): string {
  const days = calendarDays(now, at);
  const weekday = WEEKDAYS[at.getDay()] ?? "";
  const day =
    days === 0
      ? "Today"
      : days === 1
        ? "Tomorrow"
        : days < 7
          ? weekday.slice(0, 3)
          : days < 14
            ? `Next ${weekday}`
            : `${at.getDate()} ${MONTHS[at.getMonth()]?.slice(0, 3)}`;
  return `${day} ${clockTime(at).replace(":00", "")}`;
}
