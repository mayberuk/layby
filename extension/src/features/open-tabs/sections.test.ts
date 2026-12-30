import { newShared, type Rule, type Shared } from "@layby/shared";
import { afterAll, beforeAll, describe, expect, test, vi } from "vite-plus/test";
import type { OpenTab, SnoozedTab } from "../../tabs/saved-tab";
import {
  describeCurrent,
  sections,
  type SectionsInput,
  timeLeft,
  wouldHaveClosed,
} from "./sections";

const OWN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

beforeAll(() => {
  vi.stubGlobal("chrome", {
    runtime: { getURL: (path: string) => `${OWN}/${path.replace(/^\//, "")}` },
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Tuesday 29 December 2026, 2:10 pm. */
const NOW = new Date(2026, 11, 29, 14, 10).getTime();
const LONG_AGO = NOW - 30 * DAY;

const common = {
  version: 1 as const,
  windowId: 1,
  index: 0,
  pinned: false,
  group: null,
  active: false,
  openedAt: LONG_AGO,
  lastUsed: NOW,
  kept: false,
  pinnedBy: null,
  movedByHand: false,
  dormant: false,
  fromApp: false,
  askedForCopy: false,
  audible: false,
  joined: null,
  backAt: null,
};

let made = 0;

function open(title: string, more: Partial<OpenTab> = {}): OpenTab {
  made++;
  return {
    ...common,
    key: `open-${made}`,
    url: `https://acme.example/${made}`,
    title,
    state: "open",
    tabId: made,
    leaving: null,
    moving: false,
    notBefore: null,
    ...more,
  };
}

function snoozed(title: string, until: number): SnoozedTab {
  made++;
  return {
    ...common,
    key: `snoozed-${made}`,
    url: `https://acme.example/${made}`,
    title,
    state: "snoozed",
    snoozedAt: NOW - HOUR,
    until,
  };
}

/** Closing after 3 days, as at the start, unless the tab is given another last use. */
const closingIn = (title: string, ms: number, more: Partial<OpenTab> = {}) =>
  open(title, { lastUsed: NOW + ms - 3 * DAY, ...more });

const input = (more: Partial<SectionsInput>): SectionsInput => ({
  open: [],
  snoozed: [],
  duplicates: new Set(),
  shared: newShared(),
  watch: { awakeSince: LONG_AGO, editedAt: LONG_AGO, dueAt: null },
  installedAt: LONG_AGO,
  currentTabId: null,
  now: NOW,
  ...more,
});

const listed = (more: Partial<SectionsInput>) =>
  sections(input(more)).map(({ title, rows }) => [
    title,
    rows.map(({ tab, value }) => `${tab.title}: ${value}`),
  ]);

const rule = (then: Rule["then"], value = "acme.example"): Rule => ({
  id: "r1",
  when: "tab",
  any: false,
  conditions: [{ look: "site", value }],
  then,
});

const withRules = (...rules: Rule[]): Shared => ({ ...newShared(), rules });

describe("timeLeft", () => {
  test.each([
    [0, "1 min"],
    [20_000, "1 min"],
    [12 * MINUTE, "12 min"],
    [59 * MINUTE, "59 min"],
    [60 * MINUTE, "1 h"],
    [9 * HOUR + 59 * MINUTE, "10 h"],
    [10 * HOUR, "10 h"],
    [22 * HOUR, "22 h"],
    [35 * HOUR, "35 h"],
    [36 * HOUR, "2 days"],
    [3 * DAY, "3 days"],
  ])("%i ms is said as %s", (ms, said) => {
    expect(timeLeft(ms)).toBe(said);
  });
});

describe("sections", () => {
  test("tabs are under the calendar day they close, soonest first", () => {
    // Midnight is 9 h 50 min away.
    const midnight = new Date(2026, 11, 30).getTime() - NOW;
    const tabs = [
      closingIn("day after", midnight + DAY),
      closingIn("last of tomorrow", midnight + DAY - MINUTE),
      closingIn("first of tomorrow", midnight),
      closingIn("last of today", midnight - MINUTE),
      closingIn("soon", 12 * MINUTE),
    ];

    expect(listed({ open: tabs })).toEqual([
      ["Closes today", ["soon: 12 min", "last of today: 10 h"]],
      ["Closes tomorrow", ["first of tomorrow: 10 h", "last of tomorrow: 34 h"]],
      ["Later", ["day after: 34 h"]],
    ]);
  });

  test("only times under 10 hours stand out", () => {
    const tabs = [closingIn("under", 10 * HOUR - MINUTE), closingIn("at", 10 * HOUR)];

    const rows = sections(input({ open: tabs })).flatMap((section) => section.rows);

    expect(rows.map(({ tab, soon }) => [tab.title, soon])).toEqual([
      ["under", true],
      ["at", false],
    ]);
  });

  test("a tab with no closing time is last, under Later, and says why", () => {
    const shared = { ...newShared(), closeAfter: null };
    const tabs = [
      open("pinned", { pinned: true }),
      open("kept", { kept: true }),
      open("no limit"),
      open("timed", { lastUsed: NOW - 12 * DAY, url: "https://timed.example/" }),
    ];

    expect(
      listed({
        open: tabs,
        shared: { ...shared, rules: [rule({ close: 14 * DAY }, "timed.example")] },
      }),
    ).toEqual([["Later", ["timed: 2 days", "pinned: Pinned", "kept: Kept", "no limit: No limit"]]]);
  });

  test("Layby's own page never closes, so it has no limit", () => {
    const own = open("Rules", { url: `${OWN}/rules.html`, lastUsed: LONG_AGO });

    expect(listed({ open: [own] })).toEqual([["Later", ["Rules: No limit"]]]);
    expect(describeCurrent(own, newShared()).line).toBe("Stays open");
    expect(wouldHaveClosed(input({ open: [own], installedAt: NOW - DAY }))?.tabs).toEqual([]);
  });

  test("a rule's limit wins over the one for any other tab", () => {
    const tabs = [
      open("ruled", { lastUsed: NOW - 5 * MINUTE }),
      open("other", { lastUsed: NOW - 5 * MINUTE, url: "https://other.example/" }),
    ];

    expect(listed({ open: tabs, shared: withRules(rule({ close: 20 * MINUTE })) })).toEqual([
      ["Closes today", ["ruled: 15 min"]],
      ["Later", ["other: 3 days"]],
    ]);
    expect(listed({ open: [tabs[0]!], shared: withRules(rule({ close: null })) })).toEqual([
      ["Later", ["ruled: No limit"]],
    ]);
  });

  test("in the first week nothing closes before the week ends", () => {
    const tab = open("old", { lastUsed: NOW - 20 * DAY });

    expect(listed({ open: [tab], installedAt: NOW - 6 * DAY })).toEqual([
      ["Closes tomorrow", ["old: 24 h"]],
    ]);
  });

  test("a tab Chrome refused to unload waits until it may be tried again", () => {
    const tab = closingIn("stubborn", -HOUR, { notBefore: NOW + 30 * MINUTE });

    expect(listed({ open: [tab] })).toEqual([["Closes today", ["stubborn: 30 min"]]]);
  });

  test("a tab in front of another window or playing counts from now", () => {
    const tabs = [
      open("in front", { lastUsed: NOW - 2 * DAY, active: true }),
      open("playing", { lastUsed: NOW - 2 * DAY, audible: true }),
    ];

    expect(listed({ open: tabs })).toEqual([["Later", ["in front: 3 days", "playing: 3 days"]]]);
  });

  test("returned and snoozed tabs come first, and every tab appears once", () => {
    const current = open("current", { active: true });
    const back = open("back", { backAt: NOW - MINUTE });
    const friday = new Date(2027, 0, 1, 14).getTime();
    const tonight = new Date(2026, 11, 29, 18).getTime();
    const dormant = closingIn("asleep", 2 * DAY, { dormant: true });

    const result = sections(
      input({
        open: [current, back, dormant],
        snoozed: [snoozed("fri", friday), snoozed("tonight", tonight)],
        currentTabId: current.tabId,
      }),
    );

    expect(
      result.map(({ title, rows }) => [
        title,
        rows.map((row) => `${row.tab.title}: ${row.value}${row.dormant ? ", dormant" : ""}`),
      ]),
    ).toEqual([
      ["Just back", ["back: Snoozed until now"]],
      ["Coming back", ["tonight: Today 6 pm", "fri: Fri 2 pm"]],
      ["Later", ["asleep: 2 days, dormant"]],
    ]);
  });

  test("with nothing to list there are no headings", () => {
    expect(listed({})).toEqual([]);
  });
});

describe("closing switches and duplicates", () => {
  const firstWeek = NOW - DAY;

  test("when both switches are off, the popup shows open tabs without deadlines", () => {
    const old = open("old", { lastUsed: NOW - 9 * DAY });
    const shared = {
      ...withRules(rule({ close: 20 * MINUTE })),
      closesUnused: false,
      closesDuplicates: false,
    };

    expect(listed({ open: [old], shared })).toEqual([["Open tabs", ["old: No limit"]]]);
    expect(describeCurrent(old, shared).line).toBe("Stays open");
    expect(wouldHaveClosed(input({ open: [old], shared, installedAt: firstWeek }))).toBeNull();
  });

  test("a duplicate's countdown and first-week reason follow its one-hour limit", () => {
    const copy = open("older copy", { lastUsed: NOW - 40 * MINUTE });
    const winner = open("current copy", { url: copy.url, active: true });
    const shared = { ...newShared(), closesUnused: false };
    const tabs = {
      open: [copy, winner],
      currentTabId: winner.tabId,
      duplicates: new Set([copy.key]),
      shared,
    };

    expect(listed(tabs)).toEqual([["Closes today", ["older copy: 20 min"]]]);
    expect(listed({ ...tabs, shared: newShared() })).toEqual([
      ["Closes today", ["older copy: 20 min"]],
    ]);
    expect(listed({ ...tabs, shared: withRules(rule({ close: 20 * MINUTE })) })).toEqual([
      ["Closes today", ["older copy: 1 min"]],
    ]);
    expect(listed({ ...tabs, shared: { ...newShared(), closesDuplicates: false } })).toEqual([
      ["Later", ["older copy: 3 days"]],
    ]);
    expect(wouldHaveClosed(input({ ...tabs, installedAt: firstWeek }))?.tabs).toEqual([]);
    expect(
      wouldHaveClosed(input({ ...tabs, installedAt: firstWeek, now: NOW + 20 * MINUTE }))?.tabs,
    ).toEqual([{ tab: copy, why: "Same address as another tab" }]);
  });
});

describe("the first week's list", () => {
  const installedAt = NOW - 2 * DAY;

  test("holds the overdue tabs that aren't in use, with when closing starts", () => {
    const tabs = [
      open("just overdue", { lastUsed: NOW - 3 * DAY }),
      open("long overdue", { lastUsed: NOW - 9 * DAY }),
      open("not yet", { lastUsed: NOW - 3 * DAY + MINUTE }),
      open("in front", { lastUsed: NOW - 9 * DAY, active: true }),
      open("playing", { lastUsed: NOW - 9 * DAY, audible: true }),
      open("pinned", { lastUsed: NOW - 9 * DAY, pinned: true }),
      open("kept", { lastUsed: NOW - 9 * DAY, kept: true }),
    ];

    const list = wouldHaveClosed(input({ open: tabs, installedAt }));

    expect(list?.starts).toBe(installedAt + 7 * DAY);
    expect(list?.tabs.map(({ tab, why }) => [tab.title, why])).toEqual([
      ["long overdue", "Unused for 3 days"],
      ["just overdue", "Unused for 3 days"],
    ]);
  });

  test("names the rule's limit", () => {
    const tab = open("ruled", { lastUsed: NOW - HOUR });
    const shared = withRules(rule({ close: 20 * MINUTE }));

    expect(wouldHaveClosed(input({ open: [tab], shared, installedAt }))?.tabs[0]?.why).toBe(
      "Unused for 20 minutes",
    );
  });

  test("is gone once the week is over", () => {
    const tabs = [open("old", { lastUsed: NOW - 9 * DAY })];

    expect(wouldHaveClosed(input({ open: tabs, installedAt: NOW - 7 * DAY }))).toBeNull();
    expect(
      wouldHaveClosed(input({ open: tabs, installedAt: NOW - 7 * DAY + 1 }))?.tabs,
    ).toHaveLength(1);
  });
});

describe("the current tab's line", () => {
  const reviews = { id: 1, title: "Reviews", color: "orange", collapsed: false };

  test.each([
    ["a group with a limit", { group: reviews }, {}, "Reviews, closes after 3 days unused"],
    ["no group", {}, {}, "Closes after 3 days unused"],
    ["pinned", { pinned: true }, {}, "Pinned, stays open"],
    ["kept", { kept: true }, {}, "Stays open"],
    ["kept in a group", { kept: true, group: reviews }, {}, "Reviews, stays open"],
    ["no limit", {}, { closeAfter: null }, "Stays open"],
    ["two weeks", {}, { closeAfter: 14 * DAY }, "Closes after 2 weeks unused"],
  ])("with %s", (_, tab, shared, line) => {
    expect(describeCurrent(open("x", tab), { ...newShared(), ...shared }).line).toBe(line);
  });

  test("names the highest matching tab rule, and none when nothing matches", () => {
    const lower = { ...rule({ place: "end" }), id: "r2" };

    expect(describeCurrent(open("x"), withRules(rule({ close: DAY }), lower)).rule).toBe("r1");
    expect(describeCurrent(open("x"), withRules(rule({ close: DAY }, "other.example"))).rule).toBe(
      null,
    );
  });

  test("offers to always pin the site, unless a rule pins it or it has no host", () => {
    const tab = open("x", { url: "https://calendar.example:8080/week" });

    expect(describeCurrent(tab, newShared()).site).toBe("calendar.example");
    expect(describeCurrent(tab, withRules(rule({ pin: true }, "calendar.example"))).site).toBe(
      null,
    );
    expect(describeCurrent(open("x", { url: "data:text/html,hi" }), newShared()).site).toBe(null);
  });
});

test.each([
  [true, "Closes after 1 hour unused", "Closes today", ["Unused for 1 hour"]],
  [undefined, "Closes after 3 days unused", "Later", []],
])(
  "with links on %s, a tab from another app is timed by the rules in use",
  (linksOn, line, heading, overdue) => {
    const shared = withRules({ ...rule({ close: HOUR }), when: "link" });
    const fresh = open("Orders", { fromApp: true });
    const old = open("Invoices", { fromApp: true, lastUsed: NOW - 2 * HOUR });

    expect(describeCurrent(fresh, shared, linksOn).line).toBe(line);
    expect(listed({ open: [fresh], shared, linksOn }).map(([title]) => title)).toEqual([heading]);
    const week = input({ open: [old], shared, linksOn, installedAt: NOW - DAY });
    expect(wouldHaveClosed(week)?.tabs.map(({ why }) => why)).toEqual(overdue);
  },
);
