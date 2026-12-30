import { afterAll, beforeAll, expect, test, vi } from "vite-plus/test";
import {
  firstSquare,
  parseSnooze,
  sayShortly,
  sayStart,
  sayTime,
  SQUARES,
  squares,
} from "./snooze";

// The tables below make dates as the file loads, so the zone is set first.
vi.stubEnv("TZ", "America/New_York");
beforeAll(() => {
  expect(new Date(2027, 0, 1).getTimezoneOffset()).toBe(300);
  expect(new Date(2027, 6, 1).getTimezoneOffset()).toBe(240);
});
afterAll(() => {
  vi.unstubAllEnvs();
});

const dec = (day: number, hour = 9, minute = 0) => new Date(2026, 11, day, hour, minute);
const jan = (day: number, hour = 9, minute = 0) => new Date(2027, 0, day, hour, minute);
const tuesday = dec(29, 14, 10);
const friday = jan(1, 13);

test.each([
  ["fri 2pm", jan(1, 14)],
  ["tomorrow", dec(30)],
  ["tonight", dec(29, 20)],
  ["in 3 hours", dec(29, 17, 10)],
  ["5:10pm", dec(29, 17, 10)],
  ["fri 2", jan(1, 14)],
])("the spec's %s", (text, at) => {
  expect(parseSnooze(text, tuesday)).toEqual(at);
});

test.each([
  ["in 20m", dec(29, 14, 30)],
  ["in 20 min", dec(29, 14, 30)],
  ["in 20 mins", dec(29, 14, 30)],
  ["in 20 minutes", dec(29, 14, 30)],
  ["in 1h", dec(29, 15, 10)],
  ["in 1 hour", dec(29, 15, 10)],
  ["in 2d", dec(31, 14, 10)],
  ["in 1 day", dec(30, 14, 10)],
  ["in 2 days", dec(31, 14, 10)],
  ["in 365 days", new Date(2027, 11, 29, 14, 10)],
  ["in 8760 hours", new Date(2027, 11, 29, 14, 10)],
  ["  FRI 2PM  ", jan(1, 14)],
  ["friday 2 pm", jan(1, 14)],
  ["thurs", dec(31)],
  ["wed", dec(30)],
  ["sat 11:30am", jan(2, 11, 30)],
  ["tue", jan(5)],
  ["today 5pm", dec(29, 17)],
  ["tonight 11pm", dec(29, 23)],
  ["tonight 8", dec(29, 20)],
  ["tonight 12", dec(30, 0)],
  ["tonight 12am", dec(30, 0)],
  ["0:30", dec(30, 0, 30)],
  ["tomorrow 6", dec(30, 18)],
  ["tomorrow 7", dec(30, 7)],
  ["tomorrow 12am", dec(30, 0)],
  ["tomorrow 12pm", dec(30, 12)],
  ["5pm", dec(29, 17)],
  ["17:10", dec(29, 17, 10)],
  ["11:59 pm", dec(29, 23, 59)],
  ["9", dec(30)],
  ["2:10pm", dec(30, 14, 10)],
])("%s is read", (text, at) => {
  expect(parseSnooze(text, tuesday)).toEqual(at);
});

test.each([
  "",
  "soon",
  "fri 2pm xyz",
  "next fri",
  "fr",
  "fridayy",
  "in 3",
  "in 3 weeks",
  "in 0 minutes",
  "in 0 days",
  "in 366 days",
  "in 8761 hours",
  "in 525601 minutes",
  "24:00",
  "9:60",
  "13pm",
  "0am",
  "5:1pm",
  "tomorrow at 9",
  "today",
  "today 9am",
  "today 2:10pm",
])("%j gives nothing", (text) => {
  expect(parseSnooze(text, tuesday)).toBeNull();
});

test("tonight has passed at 9 pm", () => {
  expect(parseSnooze("tonight", dec(29, 21))).toBeNull();
});

test("on a Friday, fri means a week from now", () => {
  expect(parseSnooze("fri 2pm", friday)).toEqual(jan(8, 14));
});

test.each([
  ["tomorrow", jan(1)],
  ["9", jan(1)],
  ["11:59pm", jan(1, 23, 59)],
  ["in 1 minute", jan(1, 0, 0)],
  ["tonight", null],
])("at 11:59 pm on 31 December, %s", (text, at) => {
  expect(parseSnooze(text, dec(31, 23, 59))).toEqual(at);
});

test.each([
  [dec(31, 14, 10), jan(1)],
  [new Date(2027, 1, 28, 14, 10), new Date(2027, 2, 1, 9)],
  [new Date(2028, 1, 28, 14, 10), new Date(2028, 1, 29, 9)],
])("tomorrow from %s is the next date", (now, at) => {
  expect(parseSnooze("tomorrow", now)).toEqual(at);
});

test.each([
  [new Date(2027, 2, 13, 14, 10), "in 1 day", "2027-03-14T18:10:00Z"],
  [new Date(2027, 2, 13, 14, 10), "tomorrow", "2027-03-14T13:00:00Z"],
  [new Date(2027, 2, 13, 14, 10), "in 24 hours", "2027-03-14T19:10:00Z"],
  [new Date(2027, 10, 6, 14, 10), "in 1 day", "2027-11-07T19:10:00Z"],
  [new Date(2027, 10, 6, 14, 10), "tomorrow", "2027-11-07T14:00:00Z"],
  [new Date(2027, 10, 6, 14, 10), "in 24 hours", "2027-11-07T18:10:00Z"],
])("across a clock change from %s, %s", (now, text, at) => {
  expect(parseSnooze(text, now)).toEqual(new Date(at));
});

const week = [dec(29), dec(30), dec(31), jan(1), jan(2), jan(3), jan(4)];

test("the squares are seven days at 9 am, 2 pm and 6 pm, with those gone marked", () => {
  const row = (hour: number, gone: number) =>
    week.map((date, day) => ({
      day,
      hour,
      at: new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour),
      past: day < gone,
    }));
  expect(SQUARES).toEqual({ days: 7 });
  expect(squares(tuesday)).toEqual([...row(9, 1), ...row(14, 1), ...row(18, 0)]);
});

test("a square that is exactly now has passed", () => {
  expect(squares(dec(29, 14)).find((square) => square.day === 0 && square.hour === 14)?.past).toBe(
    true,
  );
});

test.each([
  [tuesday, dec(30)],
  [dec(31, 23, 59), jan(1)],
])("the first square from %s is the next day at 9 am", (now, at) => {
  expect(firstSquare(now)).toEqual(at);
});

test.each([
  [tuesday, dec(29, 17, 10), "today, 5:10 pm", "Today 5:10 pm"],
  [tuesday, dec(29, 18), "today, 6:00 pm", "Today 6 pm"],
  [tuesday, dec(30), "tomorrow, 9:00 am", "Tomorrow 9 am"],
  [tuesday, dec(31, 12), "Thursday, 12:00 pm", "Thu 12 pm"],
  [tuesday, jan(1, 14), "Friday, 2:00 pm", "Fri 2 pm"],
  [tuesday, jan(2, 0), "Saturday, 12:00 am", "Sat 12 am"],
  [tuesday, jan(4, 9, 5), "Monday, 9:05 am", "Mon 9:05 am"],
  [tuesday, jan(5, 14), "next Tuesday, 2:00 pm", "Next Tuesday 2 pm"],
  [friday, jan(8, 14), "next Friday, 2:00 pm", "Next Friday 2 pm"],
  [tuesday, jan(11), "next Monday, 9:00 am", "Next Monday 9 am"],
  [tuesday, jan(12), "12 January, 9:00 am", "12 Jan 9 am"],
  [new Date(2027, 2, 13, 23), new Date(2027, 2, 15, 0, 30), "Monday, 12:30 am", "Mon 12:30 am"],
])("from %s, %s is said as %s", (now, at, long, short) => {
  expect(sayTime(at, now)).toBe(long);
  expect(sayShortly(at, now)).toBe(short);
});

const own = { morning: 7, afternoon: 13, evening: 19, tonight: 22 };

test.each([
  ["tomorrow", new Date(2026, 11, 30, 7)],
  ["fri", new Date(2027, 0, 1, 7)],
  ["tonight", new Date(2026, 11, 29, 22)],
])("with times of its own, %s means them", (text, at) => {
  expect(parseSnooze(text, new Date(2026, 11, 29, 14, 10), own)).toEqual(at);
});

test("with times of its own, the grid's rows and first square use them", () => {
  const now = new Date(2026, 11, 29, 14, 10);
  const rows = squares(now, own).filter(({ day }) => day === 0);

  expect(rows.map(({ hour }) => hour)).toEqual([7, 13, 19]);
  expect(firstSquare(now, own)).toEqual(new Date(2026, 11, 30, 7));
});

test("once today has no time left, the grid begins tomorrow", () => {
  const grid = squares(dec(29, 18));

  expect(grid.filter(({ day }) => day === 0).map(({ at }) => at)).toEqual([
    dec(30),
    dec(30, 14),
    dec(30, 18),
  ]);
  expect(grid.some(({ past }) => past)).toBe(false);
});

test.each([
  [dec(30, 14, 10), "tomorrow, 2:10 pm"],
  [jan(4, 14, 10), "Monday, 2:10 pm"],
  [jan(5, 14, 10), "Tuesday, Jan 5, 2:10 pm"],
])("a first week ending %s is said as %s", (at, said) => {
  expect(sayStart(at, tuesday)).toBe(said);
});
