import { expect, test } from "vite-plus/test";
import { isNewer, merged } from "@layby/shared/protocol";

test.each([
  ["later timestamp", { changedAt: 2, value: "Acme" }, { changedAt: 1, value: "Freelance" }, true],
  [
    "earlier timestamp",
    { changedAt: 1, value: "Freelance" },
    { changedAt: 2, value: "Acme" },
    false,
  ],
  [
    "more of the new choices at the same time",
    { changedAt: 1, value: { closesUnused: true } },
    { changedAt: 1, value: { name: "Acme" } },
    true,
  ],
  ["no local copy", { changedAt: 0, value: null }, null, true],
  [
    "later JSON text at the same time",
    { changedAt: 1, value: "acme" },
    { changedAt: 1, value: "Freelance" },
    true,
  ],
  [
    "earlier JSON text at the same time",
    { changedAt: 1, value: "Freelance" },
    { changedAt: 1, value: "acme" },
    false,
  ],
  [
    "JSON text orders numbers as text",
    { changedAt: 1, value: 9 },
    { changedAt: 1, value: 10 },
    true,
  ],
  [
    "identical JSON and time",
    { changedAt: 1, value: { name: "Acme" } },
    { changedAt: 1, value: { name: "Acme" } },
    false,
  ],
])("%s", (_case, theirs, mine, expected) => {
  expect(isNewer(theirs, mine)).toBe(expected);
});

test("a newer copy takes only the choices it lacks from an older one", () => {
  const older = { changedAt: 1, value: { closesUnused: false, snooze: 1, name: "Acme" } };
  const newer = { changedAt: 2, value: { closesUnused: true, name: "Freelance" } };
  const both = { changedAt: 2, value: { closesUnused: true, snooze: 1, name: "Freelance" } };

  expect(merged(newer, older)).toEqual(both);
  expect(merged(older, newer)).toEqual(both);
});
