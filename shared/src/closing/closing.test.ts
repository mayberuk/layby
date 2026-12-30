import { expect, test } from "vite-plus/test";
import { readRules } from "../rules/match";
import { newShared, type Rule, type Shared } from "../settings";
import {
  AFTER_AN_EDIT,
  AFTER_WAKING,
  closesAt,
  dormantAt,
  type DormantTab,
  FIRST_WEEK,
  LATE,
  limitFor,
  nextCheck,
  overdueAt,
  wokeLate,
  type Timed,
  type Watch,
} from "./closing";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const NOW = 30 * DAY;
const LIMIT = 2 * HOUR;

const quiet: Watch = { awakeSince: 0, editedAt: 0, dueAt: null };
const used = (ago: number, more: Partial<Timed> = {}): Timed => ({
  lastUsed: NOW - ago,
  pinned: false,
  kept: false,
  inUse: false,
  ...more,
});

test("the waiting times are the spec's", () => {
  expect([FIRST_WEEK, AFTER_WAKING, AFTER_AN_EDIT, LATE]).toEqual([
    7 * DAY,
    2 * HOUR,
    15 * MINUTE,
    2 * MINUTE,
  ]);
});

test.each<[string, number, Partial<Watch>, number, number]>([
  ["not yet due: last used plus the limit", HOUR, {}, 0, NOW + HOUR],
  ["exactly at the limit: now", LIMIT, {}, 0, NOW],
  ["long overdue: the time it became due", 5 * HOUR, {}, 0, NOW - 3 * HOUR],
  [
    "overdue before waking: 2 hours from waking",
    5 * HOUR,
    { awakeSince: NOW - 10 * MINUTE },
    0,
    NOW + 110 * MINUTE,
  ],
  ["overdue a minute after waking: its own time", LIMIT, { awakeSince: NOW - MINUTE }, 0, NOW],
  ["overdue at the moment of waking: its own time", LIMIT, { awakeSince: NOW }, 0, NOW],
  [
    "overdue a millisecond before waking: 2 hours",
    LIMIT + 1,
    { awakeSince: NOW },
    0,
    NOW + 2 * HOUR,
  ],
  [
    "rules just changed: 15 minutes from the change",
    5 * HOUR,
    { editedAt: NOW - 5 * MINUTE },
    0,
    NOW + 10 * MINUTE,
  ],
  ["due after the 15 minutes: its own time", HOUR, { editedAt: NOW - 5 * MINUTE }, 0, NOW + HOUR],
  ["first week: the seventh day", 5 * HOUR, {}, NOW - 6 * DAY, NOW + DAY],
  ["due after the first week: its own time", HOUR, {}, NOW - 7 * DAY, NOW + HOUR],
  [
    "waking is the latest of all",
    5 * HOUR,
    { awakeSince: NOW, editedAt: NOW },
    NOW - 7 * DAY,
    NOW + 2 * HOUR,
  ],
  [
    "the change is the latest of all",
    5 * HOUR,
    { awakeSince: NOW - 2 * HOUR, editedAt: NOW },
    NOW - 7 * DAY,
    NOW + 15 * MINUTE,
  ],
  [
    "the first week is the latest of all",
    5 * HOUR,
    { awakeSince: NOW, editedAt: NOW },
    NOW - 6 * DAY,
    NOW + DAY,
  ],
])("%s", (_, ago, watch, installedAt, expected) => {
  expect(closesAt(used(ago), LIMIT, { ...quiet, ...watch }, installedAt, NOW)).toBe(expected);
});

test("a tab in use counts from now", () => {
  expect(closesAt(used(5 * HOUR, { inUse: true }), LIMIT, quiet, 0, NOW)).toBe(NOW + 2 * HOUR);
});

test.each<[string, Partial<Timed>, number | null]>([
  ["a pinned tab", { pinned: true }, LIMIT],
  ["a kept tab", { kept: true }, LIMIT],
  ["a pinned tab in use", { pinned: true, inUse: true }, LIMIT],
  ["a tab with no limit", {}, null],
])("%s never closes", (_, more, limit) => {
  expect(overdueAt(used(5 * HOUR, more), limit)).toBeNull();
  expect(closesAt(used(5 * HOUR, more), limit, quiet, 0, NOW)).toBeNull();
});

test("a tab is overdue from its last use plus the limit, whatever else is going on", () => {
  expect(overdueAt(used(5 * HOUR), LIMIT)).toBe(NOW - 3 * HOUR);
  expect(overdueAt(used(HOUR, { inUse: true }), LIMIT)).toBe(NOW + HOUR);
});

test.each<[string, number | null, boolean]>([
  ["nothing was due", null, false],
  ["the check is still ahead", NOW + HOUR, false],
  ["the check is 2 minutes late", NOW - 2 * MINUTE, false],
  ["the check is just over 2 minutes late", NOW - 2 * MINUTE - 1, true],
])("woke late: %s", (_, dueAt, expected) => {
  expect(wokeLate({ ...quiet, dueAt }, NOW)).toBe(expected);
});

test("the next check is the soonest time still ahead", () => {
  expect(nextCheck([NOW - 1, null, NOW + 5, NOW, NOW + 3, NOW + 9], NOW)).toBe(NOW + 3);
});

test.each<[string, (number | null)[]]>([
  ["no times", []],
  ["only times that have come", [NOW - 1, NOW, null]],
])("there is no next check with %s", (_, times) => {
  expect(nextCheck(times, NOW)).toBeNull();
});

const rule = (id: string, title: string, then: Rule["then"], when: Rule["when"] = "tab"): Rule => ({
  id,
  when,
  any: false,
  conditions: [{ look: "title", value: title }],
  then,
});
const sharing = (...rules: Rule[]): Shared => ({ ...newShared(), rules });
const outcomeOf = (title: string, shared: Shared) =>
  readRules(shared).settle({ url: "https://acme.example/", title });

test.each<[string, Shared, number | null]>([
  ["no rule: the 3 days of any other tab", sharing(), 3 * DAY],
  ["a rule without a limit: still 3 days", sharing(rule("a", "acme", { place: "end" })), 3 * DAY],
  ["a rule with a limit: that limit", sharing(rule("a", "acme", { close: 2 * HOUR })), 2 * HOUR],
  ["a rule that says never: never", sharing(rule("a", "acme", { close: null })), null],
  [
    "two rules: the limit of the highest that sets one",
    sharing(
      rule("a", "acme", { place: "end" }),
      rule("b", "acme", { close: 12 * HOUR }),
      rule("c", "acme", { close: null }),
    ),
    12 * HOUR,
  ],
  ["any other tab never closes: never", { ...sharing(), closeAfter: null }, null],
  [
    "a rule's limit counts when any other tab never closes",
    { ...sharing(rule("a", "acme", { close: DAY })), closeAfter: null },
    DAY,
  ],
])("the limit with %s", (_, shared, expected) => {
  expect(limitFor({ outcome: outcomeOf("Acme", shared) }, shared)).toBe(expected);
});

test.each<[string, Partial<DormantTab>, Shared, number | null]>([
  ["nothing decides about: 12 hours after its last use", {}, sharing(), NOW + 7 * HOUR],
  ["the wait was changed for: that wait", {}, { ...sharing(), dormantAfter: DAY }, NOW + 19 * HOUR],
  [
    "only a link rule matches: 12 hours",
    {},
    sharing(rule("a", "acme", {}, "link")),
    NOW + 7 * HOUR,
  ],
  ["a tab rule matches: never", {}, sharing(rule("a", "acme", { close: DAY })), null],
  ["is pinned: never", { pinned: true }, sharing(), null],
  ["is kept: never", { kept: true }, sharing(), null],
  ["is in a group: never", { group: true }, sharing(), null],
  ["is in use: never", { inUse: true }, sharing(), null],
  ["was moved by hand: never", { movedByHand: true }, sharing(), null],
  ["dormant is off for: never", {}, { ...sharing(), dormantAfter: null }, null],
])("a tab that %s goes dormant", (_, more, shared, expected) => {
  const tab = { ...used(5 * HOUR), outcome: outcomeOf("Acme", shared), group: false };
  expect(dormantAt({ ...tab, movedByHand: false, ...more }, shared)).toBe(expected);
});

test("with closing unused tabs off, no tab gets a limit or goes dormant", () => {
  const off = { ...newShared(), closesUnused: false };
  const outcome = readRules(newShared()).settle({ url: "https://acme.example/", title: "Acme" });
  const tab = {
    lastUsed: 0,
    pinned: false,
    kept: false,
    inUse: false,
    outcome,
    group: false,
    movedByHand: false,
  };

  expect(limitFor({ outcome: { ...outcome, close: 3_600_000 } }, off)).toBeNull();
  expect(dormantAt(tab, off)).toBeNull();
});
