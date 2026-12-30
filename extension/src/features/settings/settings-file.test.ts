import { newShared, type Shared } from "@layby/shared";
import { expect, test } from "vite-plus/test";
import { readFile, writeFile } from "./settings-file";

const shared: Shared = {
  ...newShared(),
  changedAt: 7,
  closeAfter: 86_400_000,
  closesDuplicates: false,
  snooze: { morning: 8, afternoon: 13, evening: 19, tonight: 22 },
  rules: [
    {
      id: "docs",
      when: "tab",
      any: false,
      conditions: [{ look: "site", value: "docs.acme.example" }],
      then: { close: null },
    },
  ],
  members: ["one"],
};

test("a saved file brings back the rules and settings, without the profiles they were in", () => {
  const { members: _, ...kept } = shared;

  expect(readFile(writeFile({ shared, ask: "icon", findable: false }))).toEqual({
    shared: kept,
    ask: "icon",
    findable: false,
  });
});

test("settings never chosen are saved as what they mean", () => {
  expect(readFile(writeFile({ shared }))).toMatchObject({ ask: "card", findable: true });
});

const withShared = (change: object) =>
  JSON.stringify({ layby: 1, shared: { ...newShared(), ...change }, ask: "card", findable: true });

test.each([
  ["not JSON", "rules: none"],
  ["another program's file", '{"rules":[]}'],
  ["a limit of no time at all", withShared({ closeAfter: 0 })],
  [
    "a rule that closes after a second",
    withShared({ rules: [{ ...shared.rules[0], then: { close: 1000 } }] }),
  ],
  [
    "a snooze hour past the day",
    withShared({ snooze: { morning: 30, afternoon: 13, evening: 19, tonight: 22 } }),
  ],
])("a file that is %s is refused", (_, text) => {
  expect(readFile(text)).toBeNull();
});
