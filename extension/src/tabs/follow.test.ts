import { describe, expect, test } from "vite-plus/test";
import type { LiveTab } from "../chrome/tabs";
import { follow, type Seen } from "./follow";
import type { ClosedTab, Leaving, OpenTab, SnoozedTab } from "./saved-tab";

const NOW = 50_000;
const OWN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop/";
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const ORDERS = { id: 7, title: "Orders", color: "green", collapsed: false };

const common = (key: string) => ({
  key,
  version: 1 as const,
  url: ACME,
  title: "Acme",
  windowId: 1,
  index: 0,
  pinned: false,
  group: null,
  active: false,
  openedAt: 1000,
  lastUsed: 2000,
  kept: false,
  pinnedBy: null,
  movedByHand: false,
  dormant: false,
  fromApp: false,
  askedForCopy: false,
  audible: false,
  joined: null,
  backAt: null,
});

const openTab = (key: string, tabId: number, more: Partial<OpenTab> = {}): OpenTab => ({
  ...common(key),
  state: "open",
  tabId,
  leaving: null,
  moving: false,
  notBefore: null,
  ...more,
});

const closedTab = (key: string, more: Partial<ClosedTab> = {}): ClosedTab => ({
  ...common(key),
  state: "closed",
  closedAt: 3000,
  why: { kind: "person" },
  ...more,
});

const snoozedTab = (key: string, more: Partial<SnoozedTab> = {}): SnoozedTab => ({
  ...common(key),
  state: "snoozed",
  snoozedAt: 3000,
  until: 90_000,
  ...more,
});

const liveTab = (tabId: number, more: Partial<LiveTab> = {}): LiveTab => ({
  tabId,
  windowId: 1,
  index: 0,
  url: ACME,
  title: "Acme",
  pinned: false,
  active: false,
  audible: false,
  opener: null,
  group: null,
  lastAccessed: 40_000,
  loaded: true,
  ...more,
});

/** Another tab, so that Chrome isn't reporting none at all. */
const other = openTab("other", 99, { url: "https://other.example/", index: 9 });
const otherLive = liveTab(99, { url: "https://other.example/", index: 9 });

function compare(seen: Partial<Seen>) {
  let made = 0;
  return follow({
    saved: [],
    live: [],
    away: [],
    restored: new Set(),
    newSession: false,
    closing: new Set(),
    now: NOW,
    newKey: () => `new-${++made}`,
    ownPages: OWN,
    ...seen,
  });
}

const nothing = { put: [], remove: [] };

describe("when Chrome reports no tabs", () => {
  test.each([true, false])("nothing changes, with newSession %s", (newSession) => {
    const saved = [openTab("a", 1), openTab("blank", 2, { url: "about:blank" })];
    expect(compare({ saved, newSession })).toStrictEqual(nothing);
  });
});

describe("matching records with tabs in the same session", () => {
  test("a tab is known by its id, wherever it goes", () => {
    const place = { url: BIRCH, title: "Birch", windowId: 2, index: 4, group: ORDERS };
    expect(compare({ saved: [openTab("a", 1)], live: [liveTab(1, place)] })).toStrictEqual({
      put: [openTab("a", 1, place)],
      remove: [],
    });
  });

  test("two tabs with the same address keep their own records", () => {
    const saved = [openTab("a", 1), openTab("b", 2, { index: 1 })];
    const live = [liveTab(2), liveTab(1, { index: 1 })];
    expect(compare({ saved, live })).toStrictEqual({
      put: [openTab("b", 2, { index: 0 }), openTab("a", 1, { index: 1 })],
      remove: [],
    });
  });

  test("closing one of two tabs with the same address lists that one", () => {
    const saved = [openTab("a", 1), openTab("b", 2, { index: 1 })];
    expect(compare({ saved, live: [liveTab(2, { index: 1 })] })).toStrictEqual({
      put: [closedTab("a", { closedAt: NOW })],
      remove: [],
    });
  });

  test("a tab whose id Chrome replaced is known by its address and place", () => {
    expect(compare({ saved: [openTab("a", 1)], live: [liveTab(5)] })).toStrictEqual({
      put: [openTab("a", 5)],
      remove: [],
    });
  });

  test("an id beats an address and place", () => {
    const saved = [openTab("a", 1), openTab("b", 2, { index: 1 })];
    const live = [liveTab(5), liveTab(1, { index: 1 })];
    expect(compare({ saved, live })).toStrictEqual({
      put: [
        openTab("a", 1, { index: 1 }),
        closedTab("b", { index: 1, closedAt: NOW }),
        openTab("new-1", 5, { openedAt: NOW, lastUsed: 40_000 }),
      ],
      remove: [],
    });
  });

  test.each([
    ["address", { url: BIRCH }],
    ["window", { windowId: 2 }],
    ["index", { index: 1 }],
  ])("a new id with another %s is another tab", (_, different) => {
    expect(compare({ saved: [openTab("a", 1)], live: [liveTab(5, different)] })).toStrictEqual({
      put: [
        closedTab("a", { closedAt: NOW }),
        openTab("new-1", 5, { ...different, openedAt: NOW, lastUsed: 40_000 }),
      ],
      remove: [],
    });
  });
});

describe("matching records with tabs in a new session", () => {
  const newSession = true;

  test("tabs are known by address alone, and an old id means nothing", () => {
    const saved = [openTab("a", 1), openTab("b", 2, { url: BIRCH, index: 1 })];
    const live = [
      liveTab(2, { windowId: 30, index: 5 }),
      liveTab(1, { url: BIRCH, windowId: 30, index: 6 }),
    ];
    expect(compare({ saved, live, newSession })).toStrictEqual({
      put: [
        openTab("a", 2, { windowId: 30, index: 5 }),
        openTab("b", 1, { url: BIRCH, windowId: 30, index: 6 }),
      ],
      remove: [],
    });
  });

  test("a tab in front at quit that comes back behind keeps when it was last used", () => {
    const saved = [openTab("a", 1, { active: true })];
    expect(compare({ saved, live: [liveTab(11)], newSession })).toStrictEqual({
      put: [openTab("a", 11)],
      remove: [],
    });
  });

  test("tabs with the same address pair up by window, then index", () => {
    const saved = [
      openTab("second-window", 1, { windowId: 2, index: 0 }),
      openTab("later", 2, { windowId: 1, index: 10 }),
      openTab("first", 3, { windowId: 1, index: 9 }),
    ];
    const live = [
      liveTab(13, { windowId: 40, index: 0 }),
      liveTab(12, { windowId: 30, index: 10 }),
      liveTab(11, { windowId: 30, index: 9 }),
    ];
    const { put, remove } = compare({ saved, live, newSession });
    expect(new Map(put.map((tab) => [tab.key, tab]))).toStrictEqual(
      new Map([
        ["first", openTab("first", 11, { windowId: 30, index: 9 })],
        ["later", openTab("later", 12, { windowId: 30, index: 10 })],
        ["second-window", openTab("second-window", 13, { windowId: 40, index: 0 })],
      ]),
    );
    expect(remove).toStrictEqual([]);
  });

  test("a pinned tab goes to the pinned record, though another comes first", () => {
    const saved = [openTab("plain", 1), openTab("pinned", 2, { index: 1, pinned: true })];
    const live = [liveTab(11, { pinned: true })];
    expect(compare({ saved, live, newSession })).toStrictEqual({
      put: [
        openTab("pinned", 11, { pinned: true }),
        closedTab("plain", { closedAt: NOW, why: { kind: "quit" } }),
      ],
      remove: [],
    });
  });

  test("a different pinned state still matches when nothing better does", () => {
    const saved = [openTab("pinned", 1, { pinned: true, pinnedBy: "person" })];
    expect(compare({ saved, live: [liveTab(11)], newSession })).toStrictEqual({
      put: [openTab("pinned", 11)],
      remove: [],
    });
  });

  test("one tab takes one record, and the other is listed", () => {
    const saved = [openTab("a", 1), openTab("b", 2, { index: 1 })];
    expect(compare({ saved, live: [liveTab(11)], newSession })).toStrictEqual({
      put: [openTab("a", 11), closedTab("b", { index: 1, closedAt: NOW, why: { kind: "quit" } })],
      remove: [],
    });
  });
});

describe("taking back a tab that was away", () => {
  const marks = {
    title: "Saved",
    kept: true,
    movedByHand: true,
    dormant: true,
    fromApp: true,
    askedForCopy: true,
  };
  const live = [liveTab(5, { title: "Acme" })];

  test.each([
    ["closed, when Layby is reopening it", closedTab("a", { ...marks, reopening: 9 }), {}],
    ["snoozed, when Layby is reopening it", snoozedTab("a", { ...marks, reopening: 9 }), {}],
    ["closed, in a new session", closedTab("a", marks), { newSession: true }],
    ["closed, when Chrome restored it", closedTab("a", marks), { restored: new Set([5]) }],
    ["snoozed, when Chrome restored it", snoozedTab("a", marks), { restored: new Set([5]) }],
  ])("%s, keeps its key, age and marks", (_, tab, how) => {
    expect(compare({ away: [tab], live, ...how })).toStrictEqual({
      put: [openTab("a", 5, { ...marks, title: "Acme" })],
      remove: [],
    });
  });

  test("a time of 0 still marks a tab as reopening", () => {
    expect(compare({ away: [closedTab("a", { reopening: 0 })], live }).put).toStrictEqual([
      openTab("a", 5),
    ]);
  });

  test.each([
    ["nothing says it came back", closedTab("a"), {}],
    ["another tab was the one restored", closedTab("a"), { restored: new Set([6]) }],
    ["it has another address", closedTab("a", { url: BIRCH, reopening: 9 }), { newSession: true }],
  ])("doesn't happen when %s", (_, tab, how) => {
    expect(compare({ away: [tab], live, ...how })).toStrictEqual({
      put: [openTab("new-1", 5, { openedAt: NOW, lastUsed: 40_000 })],
      remove: [],
    });
  });

  test("takes the newest of several, and each only once", () => {
    const away = [closedTab("newest"), closedTab("older"), closedTab("oldest")];
    const restored = new Set([5, 6]);
    const two = [liveTab(5), liveTab(6, { index: 1 })];
    expect(compare({ away, live: two, restored })).toStrictEqual({
      put: [openTab("newest", 5), openTab("older", 6, { index: 1 })],
      remove: [],
    });
  });

  test("passes over a newer tab that Layby isn't reopening", () => {
    const away = [closedTab("newer"), closedTab("wanted", { reopening: 9 })];
    expect(compare({ away, live }).put).toStrictEqual([openTab("wanted", 5)]);
  });

  test("a tab that comes back in front was used now", () => {
    const away = [closedTab("a", { active: true })];
    const front = [liveTab(5, { active: true })];
    expect(compare({ away, live: front, restored: new Set([5]) }).put).toStrictEqual([
      openTab("a", 5, { active: true, lastUsed: NOW }),
    ]);
  });

  test("a tab closed and restored between two comparisons was never away", () => {
    const back = liveTab(5, { windowId: 2 });
    const seen = { saved: [openTab("a", 1)], live: [back], restored: new Set([5]) };
    expect(compare({ ...seen, away: [closedTab("older")] })).toStrictEqual({
      put: [openTab("a", 5, { windowId: 2 })],
      remove: [],
    });
  });

  // Chrome creates a duplicate just as it creates a restored tab, so the two look the same.
  test("a duplicate takes an older closed record, and the first tab keeps its own", () => {
    const seen = {
      saved: [openTab("a", 1)],
      live: [liveTab(1), liveTab(5, { index: 1 })],
      restored: new Set([5]),
    };
    expect(compare({ ...seen, away: [closedTab("older")] })).toStrictEqual({
      put: [openTab("older", 5, { index: 1 })],
      remove: [],
    });
    expect(compare(seen)).toStrictEqual({
      put: [openTab("new-1", 5, { index: 1, openedAt: NOW, lastUsed: 40_000 })],
      remove: [],
    });
  });
});

test("a new tab starts now, and Chrome says when it was last used", () => {
  const tab = { url: BIRCH, title: "Birch", windowId: 2, index: 3, active: true, group: ORDERS };
  const live = [liveTab(5, tab), liveTab(6, { pinned: true, lastAccessed: 41_000 })];
  expect(compare({ live })).toStrictEqual({
    put: [
      openTab("new-1", 5, { ...tab, openedAt: NOW, lastUsed: 40_000 }),
      openTab("new-2", 6, { pinned: true, openedAt: NOW, lastUsed: 41_000 }),
    ],
    remove: [],
  });
});

describe("a tab that's still open", () => {
  const closedLeaving: Leaving = { to: "closed", why: { kind: "duplicate" }, closedAt: 4000 };

  test.each<[string, Partial<OpenTab>, Partial<LiveTab>, Partial<OpenTab>]>([
    ["takes its address", {}, { url: BIRCH }, { url: BIRCH }],
    ["takes its title", {}, { title: "Orders" }, { title: "Orders" }],
    ["takes its place", {}, { windowId: 2, index: 3 }, { windowId: 2, index: 3 }],
    ["takes its group", {}, { group: ORDERS }, { group: ORDERS }],
    ["leaves its group", { group: ORDERS }, { group: null }, { group: null }],
    ["takes its pin", {}, { pinned: true }, { pinned: true }],
    [
      "keeps who pinned it",
      { pinned: true, pinnedBy: "rule" },
      { pinned: true, index: 1 },
      { pinned: true, pinnedBy: "rule", index: 1 },
    ],
    [
      "forgets who pinned it once unpinned",
      { pinned: true, pinnedBy: "person" },
      {},
      { pinned: false, pinnedBy: null },
    ],
    ["was used now when someone arrives", {}, { active: true }, { active: true, lastUsed: NOW }],
    ["was used now when someone leaves", { active: true }, {}, { active: false, lastUsed: NOW }],
    [
      "keeps its marks",
      { kept: true, dormant: true },
      { index: 1 },
      { kept: true, dormant: true, index: 1 },
    ],
    ["stops leaving", { leaving: closedLeaving }, {}, { leaving: null }],
  ])("%s", (_, before, now, after) => {
    const seen = { saved: [openTab("a", 1, before)], live: [liveTab(1, now)] };
    expect(compare(seen)).toStrictEqual({ put: [openTab("a", 1, after)], remove: [] });
  });

  test.each<[string, Partial<OpenTab>, Partial<LiveTab>]>([
    ["nothing changed", { group: ORDERS }, { group: { ...ORDERS } }],
    ["Chrome says it was used at another time", {}, { lastAccessed: 49_000 }],
    ["it stays in front", { active: true }, { active: true, lastAccessed: 49_000 }],
    ["its title is empty", {}, { title: "" }],
    ["it isn't loaded and has another title", {}, { title: "acme.example", loaded: false }],
  ])("isn't saved again when %s", (_, before, now) => {
    const seen = { saved: [openTab("a", 1, before)], live: [liveTab(1, now)] };
    expect(compare(seen)).toStrictEqual(nothing);
  });

  test.each([
    ["title", { title: "Returns" }],
    ["colour", { color: "red" }],
    ["collapsed state", { collapsed: true }],
    ["id", { id: 8 }],
  ])("is saved when its group's %s changes", (_, change) => {
    const group = { ...ORDERS, ...change };
    const seen = { saved: [openTab("a", 1, { group: ORDERS })], live: [liveTab(1, { group })] };
    expect(compare(seen).put).toStrictEqual([openTab("a", 1, { group })]);
  });

  test("goes on leaving while this run of the code is closing it", () => {
    const saved = [
      openTab("a", 1, { leaving: closedLeaving }),
      openTab("b", 2, { index: 1, leaving: closedLeaving }),
    ];
    const live = [liveTab(1), liveTab(2, { index: 1 })];
    expect(compare({ saved, live, closing: new Set(["a"]) })).toStrictEqual({
      put: [openTab("b", 2, { index: 1 })],
      remove: [],
    });
  });
});

describe("a tab that has gone", () => {
  test.each<[string, Leaving | null, boolean, ClosedTab | SnoozedTab]>([
    ["by hand", null, false, closedTab("a", { closedAt: NOW })],
    ["with Chrome", null, true, closedTab("a", { closedAt: NOW, why: { kind: "quit" } })],
    [
      "because Layby closed it",
      { to: "closed", why: { kind: "unused", ms: 100 }, closedAt: 4000 },
      false,
      closedTab("a", { closedAt: 4000, why: { kind: "unused", ms: 100 } }),
    ],
    [
      "because Layby closed it, just before Chrome quit",
      { to: "closed", why: { kind: "duplicate" }, closedAt: 4000 },
      true,
      closedTab("a", { closedAt: 4000, why: { kind: "duplicate" } }),
    ],
    [
      "because it was snoozed",
      { to: "snoozed", until: 90_000 },
      false,
      snoozedTab("a", { snoozedAt: NOW }),
    ],
  ])("%s is kept with its reason", (_, leaving, newSession, expected) => {
    const seen = { saved: [openTab("a", 1, { leaving }), other], live: [otherLive], newSession };
    expect(compare({ ...seen, closing: new Set(["a"]) })).toStrictEqual({
      put: [expected],
      remove: [],
    });
  });

  test("keeps its marks, place and last use", () => {
    const more = { kept: true, pinned: true, pinnedBy: "rule", active: true, index: 3 } as const;
    expect(compare({ saved: [openTab("a", 1, more), other], live: [otherLive] })).toStrictEqual({
      put: [closedTab("a", { ...more, closedAt: NOW })],
      remove: [],
    });
  });

  test.each([
    "",
    "about:blank",
    "chrome://newtab/",
    "chrome://new-tab-page/",
    `${OWN}rules.html`,
    `${OWN}popup.html?from=toolbar`,
  ])("isn't listed when its address is '%s'", (url) => {
    for (const leaving of [null, { to: "snoozed", until: 90_000 } as const]) {
      const seen = { saved: [openTab("a", 1, { url, leaving }), other], live: [otherLive] };
      expect(compare(seen)).toStrictEqual({ put: [], remove: ["a"] });
    }
  });

  test.each([
    "chrome://settings/",
    "about:blank#notes",
    "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba/rules.html",
    `https://acme.example/?next=${OWN}`,
  ])("is listed when its address is %s", (url) => {
    const seen = { saved: [openTab("a", 1, { url }), other], live: [otherLive] };
    expect(compare(seen)).toStrictEqual({
      put: [closedTab("a", { url, closedAt: NOW })],
      remove: [],
    });
  });
});

test("a tab Chrome gives no address for keeps the one it had", () => {
  const saved = [openTab("acme", 1), other];
  const { put } = compare({ saved, live: [liveTab(1, { url: "", title: "" }), otherLive] });
  expect(put.filter((tab) => tab.url === "")).toEqual([]);
  expect(
    compare({ saved: [...put.filter((tab) => tab.state === "open"), ...saved], live: [otherLive] })
      .remove,
  ).toEqual([]);
});

describe("a tab playing sound", () => {
  test.each([
    ["starts", false, true],
    ["stops", true, false],
  ])("counts as used when the sound %s", (_, was, is) => {
    const saved = [openTab("a", 1, { audible: was })];
    expect(compare({ saved, live: [liveTab(1, { audible: is })] })).toStrictEqual({
      put: [openTab("a", 1, { audible: is, lastUsed: NOW })],
      remove: [],
    });
  });

  test("counts as used at a restart if it was playing when Chrome quit", () => {
    const saved = [openTab("a", 1, { audible: true })];
    const { put } = compare({ saved, live: [liveTab(1)], newSession: true });
    expect(put).toMatchObject([{ audible: false, lastUsed: NOW }]);
  });

  test("isn't used again while the sound goes on", () => {
    const saved = [openTab("a", 1, { audible: true })];
    expect(compare({ saved, live: [liveTab(1, { audible: true })] })).toStrictEqual(nothing);
  });
});

describe("a tab that came back from being snoozed", () => {
  const back = openTab("a", 1, { backAt: 9000 });

  test("stops being just back once it's in front", () => {
    expect(compare({ saved: [back], live: [liveTab(1, { active: true })] })).toStrictEqual({
      put: [openTab("a", 1, { active: true, lastUsed: NOW, backAt: null })],
      remove: [],
    });
  });

  test("is still just back while it waits behind, even when it plays sound", () => {
    expect(compare({ saved: [back], live: [liveTab(1, { audible: true })] })).toStrictEqual({
      put: [openTab("a", 1, { audible: true, lastUsed: NOW, backAt: 9000 })],
      remove: [],
    });
  });

  test("stops being just back when it is in front after a restart, as it is being looked at", () => {
    const live = [liveTab(1, { active: true })];
    expect(compare({ saved: [back], live, newSession: true })).toStrictEqual({
      put: [openTab("a", 1, { active: true, backAt: null })],
      remove: [],
    });
  });
});

test("what Layby knows about an open tab survives a change in Chrome", () => {
  const known = { moving: true, notBefore: 8000, joined: "Orders" };
  const moved = { index: 4 };
  expect(compare({ saved: [openTab("a", 1, known)], live: [liveTab(1, moved)] })).toStrictEqual({
    put: [openTab("a", 1, { ...known, ...moved })],
    remove: [],
  });
});
