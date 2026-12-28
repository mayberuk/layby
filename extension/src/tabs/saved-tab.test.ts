import { safeParse } from "valibot";
import { expect, test } from "vite-plus/test";
import { readSavedTab, type SavedTab, UndoSchema } from "./saved-tab";

const required = {
  key: "tab-acme",
  version: 1,
  title: "Acme",
  windowId: 3,
  index: 2,
  pinned: true,
  group: { id: 7, title: "Projects", color: "blue", collapsed: true },
  openedAt: 10,
  lastUsed: 20,
} as const;
const address = { url: "https://acme.example/project" };
const defaults = {
  active: false,
  kept: false,
  pinnedBy: null,
  movedByHand: false,
  dormant: false,
  fromApp: false,
  askedForCopy: false,
};
const full = {
  ...required,
  ...address,
  active: true,
  kept: true,
  pinnedBy: "rule",
  movedByHand: true,
  dormant: true,
  fromApp: true,
  askedForCopy: true,
} as const;

const open = {
  state: "open",
  tabId: 9,
  leaving: { to: "closed", why: { kind: "unused", ms: 100 }, closedAt: 30 },
} as const;
const closed = {
  state: "closed",
  closedAt: 30,
  why: { kind: "person" },
  reopening: 40,
} as const;
const snoozed = { state: "snoozed", snoozedAt: 30, until: 100, reopening: 40 } as const;

const fullRecords = [
  { ...full, ...open },
  { ...full, ...closed },
  { ...full, ...snoozed },
] satisfies SavedTab[];

test.each(fullRecords)("reads a full $state record unchanged", (raw) => {
  const original = structuredClone(raw);

  expect(readSavedTab(raw)).toStrictEqual(original);
  expect(raw).toStrictEqual(original);
});

test.each([
  ["open", { state: "open", tabId: 9 }, { leaving: null }],
  ["closed", { state: "closed", closedAt: 30, why: { kind: "quit" } }, {}],
  ["snoozed", { state: "snoozed", snoozedAt: 30, until: 100 }, {}],
] as const)("fills every default in a minimal %s record", (_, state, stateDefaults) => {
  const raw = { ...required, ...address, ...state };
  const original = structuredClone(raw);

  expect(readSavedTab(raw)).toStrictEqual({ ...original, ...defaults, ...stateDefaults });
  expect(raw).toStrictEqual(original);
});

test.each([
  ["version 2", { ...full, ...open, version: 2 }],
  ["a missing address", { ...required, ...open }],
  ["an unknown state", { ...full, ...open, state: "hidden" }],
  ["an unknown reason", { ...full, ...closed, why: { kind: "hidden" } }],
  ["an unused reason without a limit", { ...full, ...closed, why: { kind: "unused" } }],
  ["an unknown leaving state", { ...full, ...open, leaving: { to: "hidden" } }],
  ["an invalid reopening time", { ...full, ...snoozed, reopening: "soon" }],
])("rejects a record with %s without changing it", (_, raw) => {
  const original = structuredClone(raw);

  expect(readSavedTab(raw)).toBeNull();
  expect(raw).toStrictEqual(original);
});

test("a saved tab that throws when read is unreadable", () => {
  const raw = {
    get state() {
      throw new Error("Unreadable tab");
    },
  };

  expect(readSavedTab(raw)).toBeNull();
});

test("reads a leaving marker for a tab about to be snoozed", () => {
  const raw = {
    ...full,
    ...open,
    group: null,
    leaving: { to: "snoozed", until: 100 },
    pinnedBy: "person",
  };

  expect(readSavedTab(raw)).toStrictEqual(raw);
});

test("reads a tab closed as a duplicate", () => {
  const raw = { ...full, ...closed, why: { kind: "duplicate" } };

  expect(readSavedTab(raw)).toStrictEqual(raw);
});

test("undo holds the full records from before the action", () => {
  const raw = { id: "undo-acme", madeAt: 50, before: fullRecords };
  const { success, output } = safeParse(UndoSchema, raw);

  expect({ success, output }).toStrictEqual({ success: true, output: raw });
});
