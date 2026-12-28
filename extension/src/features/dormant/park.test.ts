import { newShared, readRules, type Rule, type Shared } from "@layby/shared";
import { afterAll, beforeAll, describe, expect, test, vi } from "vite-plus/test";
import type { Group, OpenTab } from "../../tabs/saved-tab";
import { park } from "./park";

const OWN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

beforeAll(() => {
  vi.stubGlobal("chrome", {
    runtime: { getURL: (path: string) => `${OWN}/${path.replace(/^\//, "")}` },
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 29, 12);

const shared = newShared();
const dormantGroup = (count: number, more: Partial<Group> = {}): Group => ({
  id: 70,
  title: `Dormant ${count}`,
  color: "grey",
  collapsed: true,
  ...more,
});

let lastId = 0;
/** A tab last used 12 hours ago, which is when it goes dormant. */
function tab(name: string, more: Partial<OpenTab> = {}): OpenTab {
  const id = ++lastId;
  return {
    key: name,
    version: 1,
    state: "open",
    url: `https://${name}.example/`,
    title: name,
    tabId: id,
    windowId: 1,
    index: id,
    pinned: false,
    group: null,
    active: false,
    openedAt: 0,
    lastUsed: NOW - 12 * HOUR,
    kept: false,
    pinnedBy: null,
    movedByHand: false,
    dormant: false,
    fromApp: false,
    askedForCopy: false,
    audible: false,
    joined: null,
    backAt: null,
    leaving: null,
    moving: false,
    notBefore: null,
    ...more,
  };
}
const parked = (name: string, group: Group, more: Partial<OpenTab> = {}) =>
  tab(name, { group, parkedIn: group.id, dormant: true, ...more });

const covering = (name: string, then: Rule["then"] = { close: 24 * HOUR }): Shared => ({
  ...shared,
  rules: [
    {
      id: name,
      when: "tab",
      any: false,
      conditions: [{ look: "site", value: `${name}.example` }],
      then,
    },
  ],
});

/** What has to happen, with tabs by name. */
function plan(tabs: OpenTab[], given: Shared = shared) {
  const { waking, put, steps } = park(tabs, given, readRules(given), NOW);
  const nameOf = (id: number) => tabs.find(({ tabId }) => tabId === id)?.key;
  return {
    waking: waking.map(({ key }) => key),
    put,
    steps: steps.map((step) =>
      step.do === "group" ? { ...step, tabIds: step.tabIds.map(nameOf) } : step,
    ),
  };
}
const nothing = { waking: [], put: [], steps: [] };
const newGroup = (count: number, windowId = 1) => ({
  title: `Dormant ${count}`,
  color: "grey",
  collapsed: true,
  windowId,
});

describe("a tab goes dormant", () => {
  test("12 hours after its last use, in a new closed grey group with a count", () => {
    expect(plan([tab("acme"), tab("birch", { active: true }), tab("cedar")])).toEqual({
      ...nothing,
      steps: [{ do: "group", tabIds: ["acme", "cedar"], into: newGroup(2) }],
    });
  });

  test.each<[string, Partial<OpenTab>, Shared]>([
    ["was used a moment later", { lastUsed: NOW - 12 * HOUR + 1 }, shared],
    ["is pinned", { pinned: true }, shared],
    ["is kept", { kept: true }, shared],
    ["is in front in its window", { active: true }, shared],
    ["is playing", { audible: true }, shared],
    ["is in a group", { group: dormantGroup(1, { title: "Work" }) }, shared],
    ["was moved by hand", { movedByHand: true }, shared],
    ["any tab rule matches", {}, covering("acme")],
    ["is Layby's own page", { url: `${OWN}/rules.html` }, shared],
    ["no tab does", {}, { ...shared, dormantAfter: null }],
  ])("unless it, or %s", (_, more, given) => {
    expect(plan([tab("acme", more)], given)).toEqual(nothing);
  });

  test("in a closed group, which is closed again because Chrome can open it for the new tab", () => {
    const closed = dormantGroup(1);
    expect(plan([parked("acme", closed), tab("birch")])).toEqual({
      ...nothing,
      steps: [
        { do: "group", tabIds: ["birch"], into: 70 },
        { do: "set-group", groupId: 70, title: "Dormant 2", collapsed: true },
      ],
    });
  });

  test("in the group its own window has, which stays as open as it is", () => {
    const open = dormantGroup(1, { collapsed: false });
    const tabs = [
      parked("acme", open),
      tab("birch"),
      tab("cedar", { windowId: 2 }),
      tab("dell", { windowId: 3, active: true }),
    ];
    expect(plan(tabs)).toEqual({
      ...nothing,
      steps: [
        { do: "group", tabIds: ["birch"], into: 70 },
        { do: "set-group", groupId: 70, title: "Dormant 2" },
        { do: "group", tabIds: ["cedar"], into: newGroup(1, 2) },
      ],
    });
  });
});

describe("a tab Layby put in the group", () => {
  test("stays there while nothing changes, and when the person opens the group to look", () => {
    const group = dormantGroup(2);
    expect(plan([parked("acme", group), parked("birch", group)])).toEqual(nothing);
    const open = dormantGroup(2, { collapsed: false });
    expect(plan([parked("acme", open), parked("birch", open)])).toEqual(nothing);
  });

  test("leaves when it's in front, and the group closes again with one fewer", () => {
    const open = dormantGroup(2, { collapsed: false });
    expect(plan([parked("acme", open, { active: true }), parked("birch", open)])).toEqual({
      ...nothing,
      waking: ["acme"],
      steps: [{ do: "set-group", groupId: 70, title: "Dormant 1", collapsed: true }],
    });
  });

  test.each<[string, Partial<OpenTab>, Shared]>([
    ["it's kept", { kept: true }, shared],
    ["a tab rule matches it", {}, covering("acme")],
  ])("leaves when %s, and the group stays as open as it is", (_, more, given) => {
    const open = dormantGroup(2, { collapsed: false });
    expect(plan([parked("acme", open, more), parked("birch", open)], given)).toEqual({
      ...nothing,
      waking: ["acme"],
      steps: [{ do: "set-group", groupId: 70, title: "Dormant 1" }],
    });
  });

  test("leaves with all the others when tabs no longer go dormant", () => {
    const group = dormantGroup(2);
    const tabs = [parked("acme", group), parked("birch", group)];
    expect(plan(tabs, { ...shared, dormantAfter: null })).toEqual({
      ...nothing,
      waking: ["acme", "birch"],
    });
  });

  test("makes room for a new group when the last one leaves as another goes dormant", () => {
    const tabs = [parked("acme", dormantGroup(1), { active: true }), tab("birch")];
    expect(plan(tabs)).toEqual({
      ...nothing,
      waking: ["acme"],
      steps: [{ do: "group", tabIds: ["birch"], into: newGroup(1) }],
    });
  });
});

describe("a tab Layby didn't put in the group stays, and is counted", () => {
  test.each<[string, Partial<OpenTab>, Shared]>([
    ["when it's in front", { active: true }, shared],
    ["when it's kept", { kept: true }, shared],
    ["when a rule matches it", {}, covering("acme")],
    ["when tabs no longer go dormant", {}, { ...shared, dormantAfter: null }],
  ])("%s", (_, more, given) => {
    const group = dormantGroup(2);
    const tabs = [tab("acme", { group, dormant: true, ...more }), parked("birch", group)];
    expect(plan(tabs, given).waking).not.toContain("acme");
  });

  test("when Layby did once, and the person moved it out and in again", () => {
    const group = dormantGroup(2);
    const again = parked("acme", group, { active: true, movedByHand: true });
    expect(plan([again, parked("birch", group)])).toEqual(nothing);
  });

  test("and the group's name says how many it holds", () => {
    const group = dormantGroup(5, { title: "Dormant" });
    const tabs = [tab("acme", { group, dormant: true }), parked("birch", group)];
    expect(plan(tabs).steps).toEqual([{ do: "set-group", groupId: 70, title: "Dormant 2" }]);
  });
});

describe("a move that was cut short", () => {
  const unnamed = dormantGroup(0, { title: "", color: "blue", collapsed: false });

  test("before Chrome named the group is done again", () => {
    expect(plan([tab("acme", { group: unnamed, parkedIn: unnamed.id })])).toEqual({
      ...nothing,
      steps: [{ do: "group", tabIds: ["acme"], into: newGroup(1) }],
    });
  });

  test("is taken back when the person has gone to the tab since", () => {
    const acme = tab("acme", { group: unnamed, parkedIn: unnamed.id, active: true });
    expect(plan([acme])).toEqual({ ...nothing, waking: ["acme"] });
  });

  test("isn't mistaken for a group whose name the person took away", () => {
    const { waking, steps } = plan([parked("acme", unnamed)]);
    expect({ waking, steps }).toEqual({ waking: [], steps: [] });
  });
});

describe("a group that only looks like Layby's", () => {
  test("isn't renamed, and no tab goes into it", () => {
    const theirs = dormantGroup(5, { id: 90, title: "Dormant" });
    const tabs = [tab("acme", { group: theirs }), tab("birch", { group: theirs }), tab("cedar")];
    expect(plan(tabs).steps).toEqual([{ do: "group", tabIds: ["cedar"], into: newGroup(1) }]);
  });

  test("keeps a tab that Layby once put in another", () => {
    const theirs = dormantGroup(1, { id: 90 });
    expect(plan([parked("acme", theirs, { parkedIn: 70, active: true })]).waking).toEqual([]);
  });
});

test("a tab outside the group isn't dormant any more", () => {
  const recent = { lastUsed: NOW, dormant: true };
  const loose = tab("acme", recent);
  const renamed = parked("birch", dormantGroup(1, { title: "Later" }), recent);
  expect(plan([loose, renamed])).toEqual({
    ...nothing,
    put: [
      { ...loose, dormant: false },
      { ...renamed, dormant: false },
    ],
  });
});

test("a tab in the rules' group it joined through a link keeps that", () => {
  const joined = tab("acme", { joined: "g-work", group: dormantGroup(1, { title: "Work" }) });
  expect(plan([joined])).toEqual(nothing);
});
