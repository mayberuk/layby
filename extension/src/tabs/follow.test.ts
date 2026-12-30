import { describe, expect, test } from "vite-plus/test";
import type { LiveTab } from "../chrome/tabs";
import { follow, type Seen } from "./follow";
import type { ClosedTab, Leaving, OpenTab, SavedTab, SnoozedTab } from "./saved-tab";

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
  loaded: true,
  ...more,
});

/** Another tab, so that Chrome isn't reporting none at all. */
const other = openTab("other", 99, { url: "https://other.example/", index: 9 });
const otherLive = liveTab(99, { url: "https://other.example/", index: 9 });

function compareAll(seen: Partial<Seen>) {
  let made = 0;
  return follow({
    saved: [],
    live: [],
    away: [],
    restored: new Set(),
    moved: new Set(),
    newSession: false,
    closing: new Set(),
    now: NOW,
    newKey: () => `new-${++made}`,
    ownPages: OWN,
    ...seen,
  });
}

/** For what has nothing to do with a dragged group, so none may be reported. */
function compare(seen: Partial<Seen>) {
  const { draggedGroups, ...changes } = compareAll(seen);
  expect(draggedGroups).toStrictEqual([]);
  return changes;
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
      put: [openTab("a", 1, { ...place, movedByHand: true })],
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
        openTab("new-1", 5, { openedAt: NOW, lastUsed: NOW }),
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
        openTab("new-1", 5, { ...different, openedAt: NOW, lastUsed: NOW }),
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

  test("a tab in front at quit that comes back behind counts as used until then", () => {
    const saved = [openTab("a", 1, { active: true })];
    expect(compare({ saved, live: [liveTab(11)], newSession })).toStrictEqual({
      put: [openTab("a", 11, { lastUsed: NOW })],
      remove: [],
    });
  });

  test("a tab that Chrome puts in front keeps when it was last used", () => {
    const live = [liveTab(11, { active: true })];
    expect(compare({ saved: [openTab("a", 1)], live, newSession })).toStrictEqual({
      put: [openTab("a", 11, { active: true })],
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
    ["closed, when Chrome restored it", closedTab("a", marks), { restored: new Set([5]) }],
    ["snoozed, when Chrome restored it", snoozedTab("a", marks), { restored: new Set([5]) }],
  ])("%s, keeps its key and marks, and was used now", (_, tab, how) => {
    expect(compare({ away: [tab], live, ...how })).toStrictEqual({
      put: [openTab("a", 5, { ...marks, title: "Acme", lastUsed: NOW })],
      remove: [],
    });
  });

  test("closed just before a new session, keeps its key, age and marks", () => {
    expect(compare({ away: [closedTab("a", marks)], live, newSession: true })).toStrictEqual({
      put: [openTab("a", 5, { ...marks, title: "Acme" })],
      remove: [],
    });
  });

  test("a time of 0 still marks a tab as reopening", () => {
    expect(compare({ away: [closedTab("a", { reopening: 0 })], live }).put).toStrictEqual([
      openTab("a", 5, { lastUsed: NOW }),
    ]);
  });

  test.each([
    ["nothing says it came back", closedTab("a"), {}],
    ["another tab was the one restored", closedTab("a"), { restored: new Set([6]) }],
    ["it has another address", closedTab("a", { url: BIRCH, reopening: 9 }), { newSession: true }],
  ])("doesn't happen when %s", (_, tab, how) => {
    expect(compare({ away: [tab], live, ...how })).toStrictEqual({
      put: [openTab("new-1", 5, { openedAt: NOW, lastUsed: NOW })],
      remove: [],
    });
  });

  test("takes the newest of several, and each only once", () => {
    const away = [closedTab("newest"), closedTab("older"), closedTab("oldest")];
    const restored = new Set([5, 6]);
    const two = [liveTab(5), liveTab(6, { index: 1 })];
    expect(compare({ away, live: two, restored })).toStrictEqual({
      put: [
        openTab("newest", 5, { lastUsed: NOW }),
        openTab("older", 6, { index: 1, lastUsed: NOW }),
      ],
      remove: [],
    });
  });

  test("passes over a newer tab that Layby isn't reopening", () => {
    const away = [closedTab("newer"), closedTab("wanted", { reopening: 9 })];
    expect(compare({ away, live }).put).toStrictEqual([openTab("wanted", 5, { lastUsed: NOW })]);
  });

  test("a tab that comes back in front was used now", () => {
    const away = [closedTab("a", { active: true })];
    const front = [liveTab(5, { active: true })];
    expect(compare({ away, live: front, restored: new Set([5]) }).put).toStrictEqual([
      openTab("a", 5, { active: true, lastUsed: NOW }),
    ]);
  });

  const MINUTES = 60_000;

  test.each<[string, SavedTab, number]>([
    ["closed for 2 minutes keeps", closedTab("a"), 2000],
    ["closed for longer has a new", closedTab("a", { closedAt: 2999 }), 3000 + 2 * MINUTES],
    ["snoozed for 2 minutes keeps", snoozedTab("a"), 2000],
    ["snoozed for longer has a new", snoozedTab("a", { snoozedAt: 2999 }), 3000 + 2 * MINUTES],
  ])("as Chrome starts, a tab %s last use", (_, away, lastUsed) => {
    const now = 3000 + 2 * MINUTES;
    const { put } = compare({ away: [away as ClosedTab], live, now, newSession: true });
    expect(put).toStrictEqual([openTab("a", 5, { lastUsed })]);
  });

  test.each<[string, SavedTab]>([
    ["closed", closedTab("a")],
    ["snoozed", snoozedTab("a")],
  ])("while Chrome runs, a tab %s a moment ago was used now", (_, away) => {
    const restored = new Set([5]);
    const { put } = compare({ away: [away as ClosedTab], live, now: 3001, restored });
    expect(put).toStrictEqual([openTab("a", 5, { lastUsed: 3001 })]);
  });

  test("a tab closed and put back in its place between two comparisons was used now", () => {
    const seen = { saved: [openTab("a", 1)], live, restored: new Set([5]) };
    expect(compare(seen)).toStrictEqual({
      put: [openTab("a", 5, { lastUsed: NOW })],
      remove: [],
    });
  });

  test("a page closed long before a restart, and open again after it, was used now", () => {
    const now = 3000 + 60 * MINUTES;
    expect(compare({ away: [closedTab("a")], live, now, newSession: true }).put).toStrictEqual([
      openTab("a", 5, { lastUsed: now }),
    ]);
  });

  // Nothing is recorded while Chrome has no window, so it may have been away for days.
  test("a tab gone and restored between two comparisons keeps its record, and was used now", () => {
    const back = liveTab(5, { windowId: 2 });
    const seen = { saved: [openTab("a", 1)], live: [back], restored: new Set([5]) };
    expect(compare({ ...seen, away: [closedTab("older")] })).toStrictEqual({
      put: [openTab("a", 5, { windowId: 2, lastUsed: NOW })],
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
      put: [openTab("older", 5, { index: 1, lastUsed: NOW })],
      remove: [],
    });
    expect(compare(seen)).toStrictEqual({
      put: [openTab("new-1", 5, { index: 1, openedAt: NOW, lastUsed: NOW })],
      remove: [],
    });
  });
});

test("a tab with no record starts now, and was used now", () => {
  const tab = { url: BIRCH, title: "Birch", windowId: 2, index: 3, active: true, group: ORDERS };
  const live = [liveTab(5, tab), liveTab(6, { pinned: true })];
  expect(compare({ live })).toStrictEqual({
    put: [
      openTab("new-1", 5, { ...tab, movedByHand: true, openedAt: NOW, lastUsed: NOW }),
      openTab("new-2", 6, { pinned: true, openedAt: NOW, lastUsed: NOW }),
    ],
    remove: [],
  });
});

describe("a tab that's still open", () => {
  const closedLeaving: Leaving = { to: "closed", why: { kind: "duplicate" }, closedAt: 4000 };

  test.each<[string, Partial<OpenTab>, Partial<LiveTab>, Partial<OpenTab>]>([
    ["takes its address", {}, { url: BIRCH }, { url: BIRCH }],
    ["takes its title", {}, { title: "Orders" }, { title: "Orders" }],
    ["takes its place", {}, { index: 3 }, { index: 3 }],
    ["takes its group", {}, { group: ORDERS }, { group: ORDERS, movedByHand: true }],
    ["leaves its group", { group: ORDERS }, { group: null }, { group: null, movedByHand: true }],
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
      { pinned: false, pinnedBy: null, movedByHand: true },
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
    ["it stays in front", { active: true }, { active: true }],
    ["its title is empty", {}, { title: "" }],
    ["it isn't loaded and has another title", {}, { title: "acme.example", loaded: false }],
  ])("isn't saved again when %s", (_, before, now) => {
    const seen = { saved: [openTab("a", 1, before)], live: [liveTab(1, now)] };
    expect(compare(seen)).toStrictEqual(nothing);
  });

  test.each([
    ["title", { title: "Returns" }, false],
    ["colour", { color: "red" }, false],
    ["collapsed state", { collapsed: true }, false],
    ["id", { id: 8 }, true],
  ])("is saved when its group's %s changes", (_, change, movedByHand) => {
    const group = { ...ORDERS, ...change };
    const seen = { saved: [openTab("a", 1, { group: ORDERS })], live: [liveTab(1, { group })] };
    expect(compare(seen).put).toStrictEqual([openTab("a", 1, { group, movedByHand })]);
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
    const more = { kept: true, pinned: true, pinnedBy: "rule", index: 3 } as const;
    expect(compare({ saved: [openTab("a", 1, more), other], live: [otherLive] })).toStrictEqual({
      put: [closedTab("a", { ...more, closedAt: NOW })],
      remove: [],
    });
  });

  test.each<[string, Partial<OpenTab>, Leaving | null, ClosedTab | SnoozedTab]>([
    ["in front", { active: true }, null, closedTab("a", { closedAt: NOW })],
    ["playing", { audible: true }, null, closedTab("a", { closedAt: NOW })],
    [
      "in front, and is snoozed,",
      { active: true },
      { to: "snoozed", until: 90_000 },
      snoozedTab("a", { snoozedAt: NOW }),
    ],
  ])("was last used as it went when it was %s", (_, use, leaving, expected) => {
    const saved = [openTab("a", 1, { ...use, leaving }), other];
    expect(compare({ saved, live: [otherLive] })).toStrictEqual({
      put: [{ ...expected, ...use, lastUsed: NOW }],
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
  const known = { notBefore: 8000, joined: "Orders" };
  const moved = { index: 4 };
  expect(compare({ saved: [openTab("a", 1, known)], live: [liveTab(1, moved)] })).toStrictEqual({
    put: [openTab("a", 1, { ...known, ...moved })],
    remove: [],
  });
});

const TREES = { id: 8, title: "Trees", color: "blue", collapsed: false };
const DORMANT = { id: 9, title: "Dormant 2", color: "grey", collapsed: true };

/** A tab that Layby put in its own group, which is what makes it that. */
const parked = openTab("parked", 98, {
  url: "https://parked.example/",
  index: 8,
  group: DORMANT,
  dormant: true,
  parkedIn: DORMANT.id,
});
const parkedLive = liveTab(98, { url: parked.url, index: 8, group: DORMANT });

/** The marks each record ends up with, whether or not it had to be saved. */
function marksAfter(seen: Partial<Seen> & { saved: OpenTab[] }) {
  const { put } = compareAll(seen);
  const latest = new Map([...seen.saved, ...put].map((tab) => [tab.key, tab]));
  return Object.fromEntries([...latest].map(([key, tab]) => [key, tab.movedByHand]));
}

describe("telling the person's moves from Layby's", () => {
  const inFront = { windowId: 1, index: 0 };

  test.each<[string, Partial<OpenTab>, Partial<LiveTab>, boolean, boolean]>([
    ["put in a group", {}, { group: ORDERS }, false, true],
    ["taken out of its group", { group: ORDERS }, {}, false, true],
    ["put in another group", { group: ORDERS }, { group: TREES }, false, true],
    ["unpinned", { pinned: true }, {}, false, true],
    ["unpinned into a group", { pinned: true }, { group: ORDERS }, false, true],
    ["put in another window", {}, { windowId: 2 }, false, true],
    ["moved, with no group", { index: 3 }, { index: 0 }, true, true],
    ["moved among the pinned tabs", { pinned: true, index: 1 }, { pinned: true }, true, true],
    ["pinned", { index: 3 }, { pinned: true }, true, false],
    ["pinned from a group", { index: 3, group: ORDERS }, { pinned: true }, true, false],
    ["shifted by a neighbour", { index: 3 }, { index: 2 }, false, false],
    [
      "in a group that was renamed",
      { group: ORDERS },
      { group: { ...ORDERS, title: "Invoices", color: "red" } },
      false,
      false,
    ],
  ])("a tab %s", (_, before, after, isMoved, expected) => {
    const seen = {
      saved: [openTab("a", 1, { ...inFront, ...before })],
      live: [liveTab(1, after)],
      moved: new Set(isMoved ? [1] : []),
    };
    expect(marksAfter(seen)).toEqual({ a: expected });

    // The same change by Layby marks nothing, and the comparison ends its move.
    const moving = [openTab("a", 1, { ...inFront, ...before, moving: true })];
    const { put } = compare({ ...seen, saved: moving });
    expect(put).toMatchObject([{ key: "a", movedByHand: false, moving: false }]);

    // Nor does a restart, when Chrome puts every tab back under a new id.
    const { put: restarted } = compare({ ...seen, newSession: true });
    expect(restarted.some((tab) => tab.movedByHand)).toBe(false);
  });

  test("a mark lasts, whoever moves the tab next", () => {
    const saved = [openTab("a", 1, { movedByHand: true, moving: true })];
    expect(marksAfter({ saved, live: [liveTab(1, { group: ORDERS })] })).toEqual({ a: true });
  });

  test("Layby's move ends though the tab didn't move", () => {
    expect(compare({ saved: [openTab("a", 1, { moving: true })], live: [liveTab(1)] })).toEqual({
      put: [openTab("a", 1)],
      remove: [],
    });
  });

  const trio = (...order: [string, number][]) =>
    order.map(([key, id], index) => openTab(key, id, { index, group: ORDERS }));
  const strip = (from: number, ...ids: number[]) =>
    ids.map((id, place) => liveTab(id, { index: from + place, group: ORDERS }));
  const saved = trio(["a", 1], ["b", 2], ["c", 3]);

  test("a tab moved to another place in its group is marked, and the ones it passed aren't", () => {
    const seen = { saved, live: strip(0, 2, 3, 1), moved: new Set([1]) };
    expect(marksAfter(seen)).toEqual({ a: true, b: false, c: false });
    expect(compareAll(seen).draggedGroups).toEqual([]);
  });

  test("a group dragged whole is reported, and none of its tabs is marked", () => {
    const seen = { saved, live: strip(4, 1, 2, 3), moved: new Set([1, 2, 3]) };
    expect(marksAfter(seen)).toEqual({ a: false, b: false, c: false });
    expect(compareAll(seen).draggedGroups).toEqual([7]);
  });

  test("a group dragged to another window is reported, and none of its tabs is marked", () => {
    const live = strip(0, 1, 2, 3).map((tab) => ({ ...tab, windowId: 2 }));
    const seen = { saved, live, moved: new Set([1, 2, 3]) };
    expect(marksAfter(seen)).toEqual({ a: false, b: false, c: false });
    expect(compareAll(seen).draggedGroups).toEqual([7]);
  });

  test("a group Layby moved isn't reported", () => {
    const moving = saved.map((tab) => ({ ...tab, moving: true }));
    const seen = { saved: moving, live: strip(4, 1, 2, 3), moved: new Set([1, 2, 3]) };
    expect(marksAfter(seen)).toEqual({ a: false, b: false, c: false });
    expect(compareAll(seen).draggedGroups).toEqual([]);
  });

  test("a move the records already show isn't a drag", () => {
    const seen = { saved, live: strip(0, 1, 2, 3), moved: new Set([3]) };
    expect(compareAll(seen).draggedGroups).toEqual([]);
  });

  test("only the group that was dragged is reported", () => {
    const tree = openTab("tree", 4, { index: 3, group: TREES });
    const seen = {
      saved: [...saved, tree],
      live: [...strip(1, 1, 2, 3), liveTab(4, { index: 0, group: TREES })],
      moved: new Set([4]),
    };
    expect(marksAfter(seen)).toEqual({ a: false, b: false, c: false, tree: false });
    expect(compareAll(seen).draggedGroups).toEqual([8]);
  });

  test("a neighbour that closes or joins doesn't change a moved group's order", () => {
    const joined = liveTab(5, { url: BIRCH, index: 2, group: ORDERS });
    const outside = openTab("outside", 5, { url: BIRCH, index: 9 });
    const live = [
      liveTab(2, { index: 1, group: ORDERS }),
      joined,
      liveTab(3, { index: 3, group: ORDERS }),
    ];
    const seen = { saved: [...saved, outside], live, moved: new Set([2, 3]) };
    const { a: _closed, ...marks } = marksAfter(seen);
    expect(marks).toEqual({ b: false, c: false, outside: true });
  });

  test("nothing is reported when the background code first sees tabs after a restart", () => {
    const seen = { saved, live: strip(4, 1, 2, 3), moved: new Set([1, 2, 3]), newSession: true };
    expect(compareAll(seen).draggedGroups).toEqual([]);
  });
});

describe("a tab seen for the first time", () => {
  const opener = liveTab(1, { group: ORDERS });
  const from = openTab("opener", 1, { group: ORDERS });

  test.each<[string, Partial<LiveTab>, Partial<OpenTab>]>([
    ["is marked in a group", { group: ORDERS }, { movedByHand: true }],
    ["isn't marked outside one", {}, { movedByHand: false }],
    ["isn't marked beside its opener", { group: ORDERS, opener: 1 }, { movedByHand: false }],
    ["is marked away from its opener", { group: TREES, opener: 1 }, { movedByHand: true }],
    ["is dormant in Layby's group", { group: DORMANT }, { movedByHand: false, dormant: true }],
    [
      "is marked in one that looks like it",
      { group: { ...DORMANT, id: 10 } },
      { movedByHand: true },
    ],
  ])("%s", (_, tab, marks) => {
    const live = [opener, liveTab(5, { url: BIRCH, index: 1, ...tab }), parkedLive];
    expect(compare({ saved: [from, parked], live }).put).toMatchObject([
      { key: "new-1", dormant: false, ...marks },
    ]);
  });
});

describe("a tab Layby put in a group", () => {
  const isIn = { group: ORDERS, putIn: "Orders" };
  const called = (title: string, id = ORDERS.id) => ({ group: { ...ORDERS, id, title } });
  const going = { putIn: "Orders", moving: true };

  test.each<[string, Partial<OpenTab>, Partial<LiveTab>, string | undefined, boolean]>([
    [
      "is still Layby's in another colour",
      isIn,
      { group: { ...ORDERS, color: "red" } },
      "Orders",
      false,
    ],
    ["is the person's once they rename the group", isIn, called("Mine"), undefined, true],
    ["is the person's once they clear the group's name", isIn, called(""), undefined, true],
    ["is the person's in another group of that name", isIn, called("Orders", 8), undefined, true],
    ["is the person's outside the group", isIn, {}, undefined, true],
    ["is in no group once it's pinned", isIn, { pinned: true }, undefined, false],
    ["is Layby's as it arrives", going, called("Orders"), "Orders", false],
    ["is Layby's in a new group with no name yet", going, called(""), "Orders", false],
    ["isn't in the group when it never arrived", going, {}, undefined, false],
    [
      "is the person's when they renamed the group as it arrived",
      going,
      called("Mine"),
      undefined,
      true,
    ],
    [
      "is Layby's once it renames the group",
      { ...isIn, putIn: "Bills", moving: true },
      called("Bills"),
      "Bills",
      false,
    ],
    [
      "is Layby's when it couldn't rename the group",
      { ...isIn, putIn: "Bills", moving: true },
      called("Orders"),
      "Orders",
      false,
    ],
    [
      "is the person's when no record says otherwise",
      { group: ORDERS },
      { ...called("Orders"), index: 1 },
      undefined,
      false,
    ],
  ])("%s", (_, before, after, putIn, movedByHand) => {
    const { put } = compare({ saved: [openTab("a", 1, before)], live: [liveTab(1, after)] });
    expect(put).toHaveLength(1);
    expect([put[0]?.putIn, put[0]?.movedByHand]).toEqual([putIn, movedByHand]);
  });

  test.each([
    ["is still Layby's after a restart", "Orders", "Orders"],
    ["is the person's when its group has another name after a restart", "Mine", undefined],
  ])("%s", (_, title, putIn) => {
    const live = [liveTab(50, called(title, 60))];
    const { put } = compare({ saved: [openTab("a", 1, isIn)], live, newSession: true });
    expect(put.map((tab) => tab.putIn)).toEqual([putIn]);
  });

  test("passes that on to tabs opened from it by links, and theirs", () => {
    const live = [
      liveTab(1, { group: ORDERS }),
      liveTab(5, { url: BIRCH, index: 1, group: ORDERS, opener: 1 }),
      liveTab(6, { url: BIRCH, index: 2, group: ORDERS, opener: 5 }),
    ];
    const { put } = compare({ saved: [openTab("a", 1, isIn)], live });
    const isLinked = { putIn: "Orders", linked: true, movedByHand: false };
    expect(put).toMatchObject([isLinked, isLinked]);
  });
});

describe("Layby's Dormant group", () => {
  test.each<[string, Partial<OpenTab>, Partial<LiveTab>, Partial<OpenTab>]>([
    ["dragged in", {}, { group: DORMANT }, { dormant: true, movedByHand: false }],
    [
      "unpinned into it",
      { pinned: true },
      { group: DORMANT },
      { dormant: true, movedByHand: false },
    ],
    ["dragged out", { group: DORMANT, dormant: true }, {}, { dormant: false, movedByHand: true }],
    [
      "dragged to another group",
      { group: DORMANT, dormant: true },
      { group: TREES },
      { dormant: false, movedByHand: true },
    ],
    [
      "taken out by Layby",
      { group: DORMANT, dormant: true, moving: true },
      {},
      { dormant: false, movedByHand: false },
    ],
    [
      "dragged into the person's own group of that name",
      {},
      { group: { ...DORMANT, id: 11, color: "blue" } },
      { dormant: false, movedByHand: true },
    ],
    [
      "dragged into the person's own group that looks the same",
      {},
      { group: { ...DORMANT, id: 10 } },
      { dormant: false, movedByHand: true },
    ],
  ])("a tab %s", (_, before, after, marks) => {
    const saved = [openTab("a", 1, before), parked];
    const live = [liveTab(1, after), parkedLive];
    expect(compare({ saved, live, moved: new Set([1]) }).put).toMatchObject([marks]);
  });

  test("a tab dragged further along inside it isn't marked", () => {
    const inside = { group: DORMANT, dormant: true, parkedIn: DORMANT.id };
    const saved = [openTab("a", 1, inside), openTab("b", 2, { ...inside, index: 1 })];
    const live = [liveTab(2, { group: DORMANT }), liveTab(1, { group: DORMANT, index: 1 })];
    expect(marksAfter({ saved, live, moved: new Set([1]) })).toEqual({ a: false, b: false });
  });

  const isIn = { group: DORMANT, dormant: true, parkedIn: DORMANT.id };
  const like = (id: number, title = DORMANT.title) => ({ group: { ...DORMANT, id, title } });
  const unnamed = { group: { id: 60, title: "", color: "blue", collapsed: false } };

  test.each<[string, Partial<OpenTab>, Partial<LiveTab>, number | "new" | undefined]>([
    ["stays parked as the count changes", isIn, like(9, "Dormant 1"), 9],
    ["isn't parked once the person moves it to one like it", isIn, like(10), undefined],
    ["isn't parked once the group has another name", isIn, like(9, "Later"), undefined],
    ["isn't parked once it's out", isIn, {}, undefined],
    ["is parked in the new group", { parkedIn: "new", moving: true }, like(60), 60],
    ["is parked in it before it has a name", { parkedIn: "new", moving: true }, unnamed, 60],
    [
      "isn't parked in one of the person's that it was dragged into on the way",
      { parkedIn: "new", moving: true },
      like(10),
      undefined,
    ],
  ])("a tab %s", (_, before, after, parkedIn) => {
    const theirs = openTab("theirs", 97, { url: BIRCH, index: 7, movedByHand: true, ...like(10) });
    const theirsLive = liveTab(97, { url: BIRCH, index: 7, ...like(10) });
    const saved = [openTab("a", 1, before), theirs];
    const { put } = compare({ saved, live: [liveTab(1, after), theirsLive] });
    expect(put).toMatchObject([{ key: "a" }]);
    expect(put[0]?.parkedIn).toBe(parkedIn);
  });

  test("follows the original Dormant group when a restored window has two copies of a page", () => {
    const theirs = { ...DORMANT, id: 10 };
    const restored = new Set([50, 51]);
    const saved = [
      openTab("parked", 1, { ...isIn, index: 1 }),
      openTab("theirs", 2, { group: theirs, movedByHand: true }),
    ];
    const live = [
      liveTab(50, { windowId: 2, group: { ...theirs, id: 60 } }),
      liveTab(51, { windowId: 2, index: 1, ...like(61) }),
    ];
    const { put } = compare({ saved, live, restored });
    expect(put).toMatchObject([
      { key: "theirs", movedByHand: true },
      { key: "parked", parkedIn: 61, dormant: true, movedByHand: false },
    ]);
    expect(put[0]?.parkedIn).toBeUndefined();
  });

  test.each([
    ["the group of that name", "Dormant 2", 60],
    ["no group of another name", "Dormant", undefined],
  ])("after a restart, a parked tab is still in %s", (_, title, parkedIn) => {
    const live = [liveTab(50, like(60, title))];
    const { put } = compare({ saved: [openTab("a", 1, isIn)], live, newSession: true });
    expect(put.map((tab) => tab.parkedIn)).toEqual([parkedIn]);
  });
});

describe("a link that's waiting to be decided", () => {
  const waiting = { arrival: { asked: BIRCH, at: 1000 }, sending: { to: "home", at: 2000 } };
  const saved = [openTab("a", 1, waiting)];
  const marksOf = (tab: SavedTab | undefined) => {
    const { arrival, sending } = tab as OpenTab;
    return { arrival, sending };
  };

  test.each([
    ["closed", { saved: [...saved, other], live: [otherLive] }],
    ["put back between two comparisons", { saved, live: [liveTab(5)], restored: new Set([5]) }],
    ["restored after a restart", { saved, live: [liveTab(5)], newSession: true }],
    ["restored after a restart with its old id", { saved, live: [liveTab(1)], newSession: true }],
  ])("is over once its tab is %s", (_, seen) => {
    const { put } = compare(seen);
    expect(put.map(marksOf)).toEqual([{ arrival: undefined, sending: undefined }]);
  });

  test("stays while its tab stays open", () => {
    const { put } = compare({ saved, live: [liveTab(1, { title: "Orders" })] });
    expect(put.map(marksOf)).toEqual([waiting]);
  });
});
