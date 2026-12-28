import { expect, test } from "vite-plus/test";
import { createJoiner, inParts, type FromHelper } from "@layby/shared/protocol";

const small = { type: "wrong-version", protocol: 1 } satisfies FromHelper;

test("keeps a small message in one item and passes non-parts through unchanged", () => {
  expect(inParts(small, 1)).toStrictEqual([small]);
  const join = createJoiner();
  expect(join(small)).toBe(small);
  expect(join("unrecognized")).toBe("unrecognized");
  const malformed = { type: "part", id: "1", index: 0, count: 1, text: "{}" };
  expect(join(malformed)).toBe(malformed);
});

test("splits just above 300,000 JSON characters and cuts at that boundary", () => {
  const start = `{"type":"share","shared":{"changedAt":0,"value":"`;

  const value = "a".repeat(299_948);
  const message = { type: "share", shared: { changedAt: 0, value } } satisfies FromHelper;
  expect(inParts(message, 3)).toStrictEqual([message]);
  expect(inParts({ type: "share", shared: { changedAt: 0, value: value + "b" } }, 3)).toStrictEqual(
    [
      { type: "part", id: 3, index: 0, count: 2, text: start + value + `b"}` },
      { type: "part", id: 3, index: 1, count: 2, text: "}" },
    ],
  );
});

test.each([
  ["three-byte characters", "界".repeat(1_000_000), 4],
  ["quotes and backslashes", "\\".concat('"').repeat(300_000), 5],
  ["a split between surrogate halves", "a".repeat(299_950) + "🙂", 2],
])("joins %s after transport with every part under 1 MB", (_case, value, count) => {
  const message = { type: "share", shared: { changedAt: 0, value } } satisfies FromHelper;
  const parts = inParts(message, 42);
  expect(parts).toHaveLength(count);
  const join = createJoiner();
  const received = parts.map((part) => {
    const text = JSON.stringify(part);
    expect(encodeURIComponent(text).replace(/%../g, "x").length).toBeLessThan(1_048_576);
    return join(JSON.parse(text));
  });
  expect(received).toStrictEqual([...Array<null>(count - 1).fill(null), message]);
});

const first = { type: "part", id: 1, index: 0, count: 3, text: `{"type":` };
const middle = { type: "part", id: 1, index: 1, count: 3, text: `"wrong-version",` };
const last = { type: "part", id: 1, index: 2, count: 3, text: `"protocol":1}` };

test.each([
  ["a missing part", last],
  ["a repeated index", first],
  ["an index equal to the count", { ...middle, index: 3 }],
  ["a fractional index", { ...middle, index: 1.5 }],
  ["a changing count", { ...middle, count: 2, text: `"wrong-version","protocol":1}` }],
])("discards the message after %s even if the remaining parts arrive", (_case, invalid) => {
  const join = createJoiner();
  expect([first, invalid, middle, last].map(join)).toStrictEqual([null, null, null, null]);
});

test("rejects a skipped index even when a repeated later index would complete valid JSON", () => {
  const join = createJoiner();
  expect([first, { ...middle, index: 2 }, last].map(join)).toStrictEqual([null, null, null]);
});

test.each([0, -1, 1.5])("rejects a part count of %s", (count) => {
  const join = createJoiner();
  expect(
    [
      { ...first, count },
      { ...middle, count, text: `"wrong-version","protocol":1}` },
    ].map(join),
  ).toStrictEqual([null, null]);
});

test("a new ID discards unfinished parts and starts afresh", () => {
  const join = createJoiner();
  expect(
    [
      first,
      { ...first, id: 2, text: `{"type":` },
      { ...middle, id: 2, text: `"wrong-version",` },
      { ...last, id: 2, text: `"protocol":2}` },
      middle,
      last,
    ].map(join),
  ).toStrictEqual([null, null, null, { type: "wrong-version", protocol: 2 }, null, null]);
});

test("passes other messages through while collecting parts", () => {
  const join = createJoiner();
  const other = { type: "others", others: [] };
  expect([first, other, middle, last].map(join)).toStrictEqual([null, other, null, small]);
});

test("drops invalid JSON without preventing the next message", () => {
  const join = createJoiner();
  expect(join({ ...first, count: 1, text: "{" })).toBeNull();
  expect(
    join({ ...first, id: 2, count: 1, text: `{"type":"wrong-version","protocol":1}` }),
  ).toStrictEqual(small);
});
