import { expect, test } from "vite-plus/test";
import {
  HELPER_NAME,
  MARK_KEY,
  PROTOCOL,
  readFromHelper,
  readToHelper,
  type FromHelper,
  type ToHelper,
} from "@layby/shared/protocol";

const acme = { id: "8f99b72f-9218-42bf-9876-cb7579adb5a9", name: "Acme" };
const freelance = { id: "b1a62452-89df-4450-843c-4e4f82a57864", name: "Freelance" };
const mark = "d4a08b74-3b0c-4091-a2c8-0bd7da1d8102";
const requestId = "48c177a4-303d-435f-b910-9c90a99199fa";
const url = "https://acme.example/";
const shared = { changedAt: 0, value: { futureRules: [{ enabled: true }, null] } };
const expected = { requestId, from: acme.id, url, reason: "rule" as const };

test("the native host name, protocol and storage key match the connection contract", () => {
  expect([HELPER_NAME, PROTOCOL, MARK_KEY]).toEqual(["layby.helper", 1, "helper.mark"]);
});

test.each([
  { type: "hello", protocol: 2, profile: acme, mark, shared },
  { type: "hello", protocol: 1, profile: acme, mark, shared: null },
  { type: "rename", name: "a" },
  { type: "rename", name: "a".repeat(100) },
  { type: "share", shared },
  { type: "open", requestId, to: freelance.id, url, reason: "rule" },
  { type: "open", requestId, to: freelance.id, url, reason: "card" },
  { type: "open", requestId, to: freelance.id, url, reason: "move" },
  { type: "answer", requestId, result: "done" },
  { type: "answer", requestId, result: "refused" },
] satisfies ToHelper[])("reads $type sent to the helper", (message) => {
  expect(readToHelper(message)).toStrictEqual(message);
});

test.each([
  {
    type: "welcome",
    protocol: 1,
    others: [{ ...freelance, here: false }],
    shared,
    expect: [expected],
  },
  { type: "welcome", protocol: 1, others: [], shared: null, expect: [] },
  { type: "wrong-version", protocol: 2 },
  { type: "others", others: [{ ...acme, here: true, name: "a".repeat(100) }] },
  { type: "share", shared: { changedAt: 9_007_199_254_740_991, value: null } },
  { type: "share", shared },
  { type: "open", ...expected },
  { type: "expect", ...expected },
  { type: "open", ...expected, reason: "card" },
  { type: "expect", ...expected, reason: "move" },
  {
    type: "welcome",
    protocol: 1,
    others: [],
    shared: null,
    expect: [{ ...expected, reason: "card" }],
  },
  { type: "answer", requestId, result: "done" },
  { type: "answer", requestId, result: "refused" },
  { type: "answer", requestId, result: "no-such-profile" },
  { type: "answer", requestId, result: "cannot-start" },
  { type: "answer", requestId, result: "no-answer" },
] satisfies FromHelper[])("reads $type sent by the helper", (message) => {
  expect(readFromHelper(message)).toStrictEqual(message);
});

test("a message with no reason reads as a rule", () => {
  const open = { type: "open", requestId, url };
  expect(readToHelper({ ...open, to: freelance.id })).toStrictEqual({
    ...open,
    to: freelance.id,
    reason: "rule",
  });
  for (const type of ["open", "expect"]) {
    expect(readFromHelper({ ...open, type, from: acme.id })).toStrictEqual({
      ...open,
      type,
      from: acme.id,
      reason: "rule",
    });
  }
  expect(
    readFromHelper({
      type: "welcome",
      protocol: 1,
      others: [],
      shared: null,
      expect: [{ requestId, from: acme.id, url }],
    }),
  ).toStrictEqual({ type: "welcome", protocol: 1, others: [], shared: null, expect: [expected] });
});

test("drops unknown fields on messages and records while preserving the shared value", () => {
  expect(
    readToHelper({
      type: "hello",
      protocol: 1,
      profile: { ...acme, here: true },
      mark,
      shared: { ...shared, name: "Acme" },
      name: "Acme",
    }),
  ).toStrictEqual({ type: "hello", protocol: 1, profile: acme, mark, shared });
  expect(
    readFromHelper({
      type: "welcome",
      protocol: 1,
      others: [{ ...freelance, here: false, folder: "Freelance" }],
      shared: { ...shared, name: "Acme" },
      expect: [{ ...expected, name: "Acme" }],
      folder: "Acme",
    }),
  ).toStrictEqual({
    type: "welcome",
    protocol: 1,
    others: [{ ...freelance, here: false }],
    shared,
    expect: [expected],
  });
});

test.each([
  ["unknown type", { type: "leave" }, { type: "leave" }],
  [
    "missing request ID",
    { type: "open", to: freelance.id, url },
    { type: "open", from: acme.id, url },
  ],
  [
    "invalid request ID",
    { type: "open", requestId: "acme", to: freelance.id, url },
    { type: "open", requestId: "acme", from: acme.id, url },
  ],
  [
    "invalid profile ID",
    { type: "open", requestId, to: "acme", url },
    { type: "expect", requestId, from: "acme", url },
  ],
  [
    "unknown reason",
    { type: "open", requestId, to: freelance.id, url, reason: "link" },
    { type: "expect", ...expected, reason: "link" },
  ],
  [
    "invalid result",
    { type: "answer", requestId, result: "no-answer" },
    { type: "answer", requestId, result: "gone" },
  ],
  [
    "empty name",
    { type: "rename", name: "" },
    { type: "others", others: [{ ...acme, name: "", here: true }] },
  ],
  [
    "101-character name",
    { type: "rename", name: "a".repeat(101) },
    { type: "others", others: [{ ...acme, name: "a".repeat(101), here: true }] },
  ],
  [
    "negative timestamp",
    { type: "share", shared: { ...shared, changedAt: -1 } },
    { type: "share", shared: { ...shared, changedAt: -1 } },
  ],
  [
    "fractional timestamp",
    { type: "share", shared: { ...shared, changedAt: 0.5 } },
    { type: "share", shared: { ...shared, changedAt: 0.5 } },
  ],
  [
    "unsafe timestamp",
    { type: "share", shared: { ...shared, changedAt: 9_007_199_254_740_992 } },
    { type: "share", shared: { ...shared, changedAt: 9_007_199_254_740_992 } },
  ],
  ["non-object", null, null],
])("returns null for %s in either direction", (_fault, toHelper, fromHelper) => {
  expect(readToHelper(toHelper)).toBeNull();
  expect(readFromHelper(fromHelper)).toBeNull();
});

test("returns null for an invalid mark or presence flag", () => {
  expect(
    readToHelper({ type: "hello", protocol: 1, profile: acme, mark: "acme", shared }),
  ).toBeNull();
  expect(readFromHelper({ type: "others", others: [{ ...freelance, here: "yes" }] })).toBeNull();
});

test("returns null when reading the message throws", () => {
  const raw = {
    get type(): string {
      throw new Error("Cannot read the type");
    },
  };
  expect(readToHelper(raw)).toBeNull();
  expect(readFromHelper(raw)).toBeNull();
});
