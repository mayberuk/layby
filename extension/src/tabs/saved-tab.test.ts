import { newShared } from "@layby/shared";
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
  audible: false,
  joined: null,
  backAt: null,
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
  audible: true,
  joined: "Projects",
  backAt: 25,
} as const;

const open = {
  state: "open",
  tabId: 9,
  leaving: { to: "closed", why: { kind: "unused", ms: 100 }, closedAt: 30 },
  moving: true,
  notBefore: 35,
  waiting: { ...address, at: 36, why: "text" },
  question: { ...address, at: 37, kind: "wrong", to: "home", rule: "orders", shown: true },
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

test.each(["moved", "rule-saved", "open-already"])("reads a minimal %s question", (kind) => {
  const waiting = { ...address, at: 36, why: "unknown" };
  const question = { ...address, kind, at: 37 };
  const raw = { ...full, ...open, waiting, question };
  expect(readSavedTab(raw)).toStrictEqual(structuredClone(raw));
});

const openDefaults = { leaving: null, moving: false, notBefore: null };

test.each([
  ["minimal open", { state: "open", tabId: 9 }, openDefaults],
  ["minimal closed", { state: "closed", closedAt: 30, why: { kind: "quit" } }, {}],
  ["minimal snoozed", { state: "snoozed", snoozedAt: 30, until: 100 }, {}],
  ["partially populated open", { state: "open", tabId: 9, kept: true }, openDefaults],
] as const)("fills every missing default in a %s record", (_, state, stateDefaults) => {
  const raw = { ...required, ...address, ...state };
  const original = structuredClone(raw);

  expect(readSavedTab(raw)).toStrictEqual({ ...defaults, ...stateDefaults, ...original });
  expect(raw).toStrictEqual(original);
});

test.each([
  ["invalid waiting reason", { ...full, ...open, waiting: { ...open.waiting, why: "none" } }],
  ["unrecognised question", { ...full, ...open, question: { ...open.question, kind: "link" } }],
  ["version 0", { ...full, ...open, version: 0 }],
  ["version 2", { ...full, ...open, version: 2 }],
  ["version 1 as a string", { ...full, ...open, version: "1" }],
  ["a missing address", { ...required, ...open }],
  ["a missing address in a closed tab", { ...required, ...closed }],
  ["a missing address in a snoozed tab", { ...required, ...snoozed }],
  ["an undefined address", { ...full, ...open, url: undefined }],
  ["an empty state", { ...full, ...open, state: "" }],
  ["an unknown state", { ...full, ...open, state: "hidden" }],
  ["an unknown reason", { ...full, ...closed, why: { kind: "hidden" } }],
  ["an unused reason without a limit", { ...full, ...closed, why: { kind: "unused" } }],
  ["an unknown leaving state", { ...full, ...open, leaving: { to: "hidden" } }],
  ["a move without the profile's name", { ...full, ...closed, why: { kind: "moved", to: "p1" } }],
  ["a move without the profile", { ...full, ...closed, why: { kind: "moved", name: "Freelance" } }],
  ["an arrival without the clicked address", { ...full, ...open, arrival: { at: 1 } }],
  ["an arrival without a time", { ...full, ...open, arrival: { asked: "" } }],
  ["a send without a profile", { ...full, ...open, sending: { at: 1 } }],
  ["a send without a time", { ...full, ...open, sending: { to: "p1" } }],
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

  const original = structuredClone(raw);

  expect(readSavedTab(raw)).toStrictEqual(original);
  expect(raw).toStrictEqual(original);
});

test("reads a tab closed as a duplicate", () => {
  const raw = { ...full, ...closed, why: { kind: "duplicate" } };
  const original = structuredClone(raw);

  expect(readSavedTab(raw)).toStrictEqual(original);
  expect(raw).toStrictEqual(original);
});

test("undo holds the full records from before the action", () => {
  const raw = { id: "undo-acme", madeAt: 50, before: fullRecords };
  const { success, output } = safeParse(UndoSchema, raw);

  expect({ success, output }).toStrictEqual({ success: true, output: raw });
});

test("undo of an edit holds the shared settings from before it, and nothing else of the profile", () => {
  const shared = { ...newShared(), changedAt: 40, linksJoinGroup: true };
  const raw = { id: "undo-edit", madeAt: 50, before: [], shared };
  expect(safeParse(UndoSchema, raw).output).toStrictEqual(raw);
  expect(safeParse(UndoSchema, { ...raw, shared: { ...shared, rules: "none" } }).success).toBe(
    false,
  );
});

const moved = { kind: "moved", to: "p1", name: "Freelance" } as const;

test.each([
  [
    "a link being decided and sent",
    {
      ...full,
      ...open,
      arrival: { asked: "https://acme.example/r", at: 50 },
      sending: { to: "p1", at: 55 },
    },
  ],
  ["a move under way", { ...full, ...open, leaving: { to: "closed", why: moved, closedAt: 30 } }],
  ["a moved tab", { ...full, ...closed, why: moved }],
])("reads %s back", (_, raw) => {
  const original = structuredClone(raw);

  expect(readSavedTab(raw)).toStrictEqual(original);
  expect(raw).toStrictEqual(original);
});
