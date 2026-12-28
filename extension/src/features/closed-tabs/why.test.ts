import { expect, test } from "vite-plus/test";
import type { Why } from "../../tabs/saved-tab";
import { whyClosed } from "./why";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const unused = (ms: number): Why => ({ kind: "unused", ms });

const cases: [string, Why, string][] = [
  ["closed by the person", { kind: "person" }, "Closed by you"],
  ["open at quit", { kind: "quit" }, "Open when Chrome quit"],
  ["a duplicate", { kind: "duplicate" }, "Same address as another tab"],
  ["moved away", { kind: "moved", to: "p1", name: "Freelance" }, "Moved to Freelance"],
  ["one minute", unused(MINUTE), "Unused for 1 minute"],
  ["minutes", unused(20 * MINUTE), "Unused for 20 minutes"],
  ["not a whole number of hours", unused(90 * MINUTE), "Unused for 90 minutes"],
  ["one hour", unused(HOUR), "Unused for 1 hour"],
  ["hours", unused(12 * HOUR), "Unused for 12 hours"],
  ["24 hours", unused(24 * HOUR), "Unused for 1 day"],
  ["days", unused(3 * DAY), "Unused for 3 days"],
  ["7 days", unused(7 * DAY), "Unused for 1 week"],
  ["not a whole number of weeks", unused(10 * DAY), "Unused for 10 days"],
  ["14 days", unused(14 * DAY), "Unused for 2 weeks"],
];

test.each(cases)("%s says why the tab closed", (_name, why, said) => {
  expect(whyClosed(why)).toBe(said);
});
