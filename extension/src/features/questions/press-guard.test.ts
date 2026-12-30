import { expect, test } from "vite-plus/test";
import { pressGuard } from "./press-guard";

test("the card can't be pressed until it has been in plain sight for half a second", () => {
  const guard = pressGuard();
  expect(guard.allows(10_000)).toBe(false);
  guard.sees(true, 10_000);
  expect(guard.allows(10_499)).toBe(false);
  expect(guard.allows(10_500)).toBe(true);
});

test("a card that's covered or faded can't be pressed, nor just after it's clear again", () => {
  const guard = pressGuard();
  guard.sees(true, 0);
  guard.sees(false, 1_000);
  expect(guard.allows(5_000)).toBe(false);
  guard.sees(true, 6_000);
  expect(guard.allows(6_499)).toBe(false);
  expect(guard.allows(6_500)).toBe(true);
});

test("a page that changes what holds the card starts the wait again", () => {
  const guard = pressGuard();
  guard.sees(true, 0);
  guard.touched(2_000);
  expect(guard.allows(2_499)).toBe(false);
  expect(guard.allows(2_500)).toBe(true);
});
