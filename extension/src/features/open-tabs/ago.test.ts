import { expect, test } from "vite-plus/test";
import { ago } from "./ago";

const now = Date.UTC(2026, 11, 29, 14, 10);
const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;

test.each([
  ["a time in the future", -hour, "Just now"],
  ["no time", 0, "Just now"],
  ["59 seconds", 59 * second, "Just now"],
  ["60 seconds", 60 * second, "1 min ago"],
  ["119 seconds", 119 * second, "1 min ago"],
  ["59 minutes", 59 * minute, "59 min ago"],
  ["60 minutes", 60 * minute, "1 h ago"],
  ["2 hours 59 minutes", 2 * hour + 59 * minute, "2 h ago"],
  ["35 hours", 35 * hour, "35 h ago"],
  ["36 hours", 36 * hour, "1 day ago"],
  ["47 hours", 47 * hour, "1 day ago"],
  ["48 hours", 48 * hour, "2 days ago"],
])("%s after its last use", (_, passed, words) => {
  expect(ago(now - passed, now)).toBe(words);
});
