import { expect, test } from "vite-plus/test";
import { newShared, type Rule, type RuleGroup, type Shared, type Then } from "../settings";
import { joinShared } from "./join";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function rule(
  id: string,
  site: string,
  then: Then = { close: DAY },
  rest: Partial<Rule> = {},
): Rule {
  return {
    id,
    when: "tab",
    any: false,
    conditions: [{ look: "site", value: site }],
    then,
    ...rest,
  };
}

const value = (rest: Partial<Shared>): Shared => ({ ...newShared(), changedAt: 100, ...rest });
const group = (id: string, name: string, color: RuleGroup["color"] = "blue") => ({
  id,
  name,
  color,
});
const many = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => rule(`${prefix}${i}`, `${prefix}${i}.example`));
const ids = (shared: Shared | null) => shared?.rules.map(({ id }) => id);
const sites = (shared: Shared | null) =>
  shared?.rules.map(({ conditions }) => conditions[0]?.value).sort();

test("ten older rules are kept above by four newer ones, fourteen in all", () => {
  const acme = value({ changedAt: 100, rules: many("a", 10), members: ["acme"] });
  const home = value({ changedAt: 500, rules: many("h", 4) });

  const joined = joinShared(acme, home, "home", 1000);

  expect(ids(joined)).toStrictEqual([
    ...["a0", "a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9"],
    ...["h0", "h1", "h2", "h3"],
  ]);
  expect(joined?.members).toStrictEqual(["acme", "home"]);
});

test.each([
  ["the time", 100, 500, 1000, 1000],
  ["their later change", 2000, 500, 1000, 2001],
  ["my later change", 100, 3000, 1000, 3001],
])("the joined value is later than both, going by %s", (_, theirs, mine, now, changedAt) => {
  const joined = joinShared(value({ changedAt: theirs }), value({ changedAt: mine }), "me", now);

  expect(joined?.changedAt).toBe(changedAt);
});

test("limits, order and the checkbox stay as in theirs", () => {
  const theirs = value({
    groups: [group("g1", "Reading"), group("g2", "Errands")],
    order: ["g2", "other", "g1", "dormant"],
    dormantAfter: 2 * HOUR,
    closeAfter: DAY,
    linksJoinGroup: true,
  });
  const mine = value({ dormantAfter: DAY, closeAfter: null });

  expect(joinShared(theirs, mine, "home", 1000)).toStrictEqual({
    ...theirs,
    changedAt: 1000,
    members: ["home"],
  });
});

test("only their members and I are members, and the others in mine are copies with their time", () => {
  const theirs = value({
    members: ["acme", "freelance"],
    copies: { side: 60, home: 50, shop: 90 },
  });
  const mine = value({
    members: ["freelance", "side"],
    changedAt: 80,
    copies: { shop: 70, bank: 40 },
  });

  const joined = joinShared(theirs, mine, "home", 1000);

  expect(joined?.members).toStrictEqual(["acme", "freelance", "home"]);
  expect(joined?.copies).toStrictEqual({ side: 80, shop: 90, bank: 40 });
});

test("a rule that only differs by its id and example stays once, as theirs has it", () => {
  const theirs = rule("a", "acme.example", { close: DAY });
  const mine = rule("b", "acme.example", { close: DAY });
  mine.conditions = [{ look: "site", value: "acme.example", example: "acme.example/pay" }];

  const joined = joinShared(value({ rules: [theirs] }), value({ rules: [mine] }), "me", 1000);

  expect(joined?.rules).toStrictEqual([theirs]);
});

test.each<[string, Partial<Rule>]>([
  ["kind", { when: "link" }],
  ["any", { any: true }],
  ["condition", { conditions: [{ look: "title", value: "acme.example" }] }],
  ["action", { then: { close: HOUR } }],
])("a rule with another %s is added", (_, change) => {
  const theirs = value({ rules: [rule("a", "acme.example")] });
  const mine = value({ rules: [{ ...rule("b", "acme.example"), ...change }] });

  expect(ids(joinShared(theirs, mine, "me", 1000))).toStrictEqual(["a", "b"]);
});

test("a rule I have twice is added once", () => {
  const mine = value({ rules: [rule("b", "home.example"), rule("c", "home.example")] });

  expect(ids(joinShared(value({}), mine, "me", 1000))).toStrictEqual(["b"]);
});

test("a changed rule with their id gets an id of its own, so each can be edited alone", () => {
  const theirs = value({ rules: [rule("a", "acme.example")] });
  const mine = value({ rules: [rule("a", "home.example")] });

  const joined = joinShared(theirs, mine, "me", 1000);

  expect(sites(joined)).toStrictEqual(["acme.example", "home.example"]);
  expect(new Set(ids(joined)).size).toBe(2);
});

test("groups with the same name become one, and the rules follow", () => {
  const theirs = value({
    groups: [group("t1", "Reviews", "orange")],
    order: ["t1", "other", "dormant"],
    rules: [rule("a", "acme.example", { group: "t1" })],
  });
  const mine = value({
    groups: [group("m1", "Reviews ", "pink"), group("m2", "Errands")],
    order: ["m1", "m2", "other", "dormant"],
    rules: [
      rule("b", "home.example", { group: "m1" }),
      rule("c", "acme.example", { group: "m1" }),
      rule("d", "shop.example", { group: "m2" }),
    ],
  });

  const joined = joinShared(theirs, mine, "me", 1000);

  expect(joined?.groups).toStrictEqual([group("t1", "Reviews", "orange"), group("m2", "Errands")]);
  expect(joined?.order).toStrictEqual(["t1", "m2", "other", "dormant"]);
  expect(joined?.rules).toStrictEqual([
    rule("a", "acme.example", { group: "t1" }),
    rule("b", "home.example", { group: "t1" }),
    rule("d", "shop.example", { group: "m2" }),
  ]);
});

test("a group they renamed is still the same group", () => {
  const theirs = value({ groups: [group("g1", "Pull requests")] });
  const mine = value({
    groups: [group("g1", "Reviews")],
    rules: [rule("b", "home.example", { group: "g1" })],
  });

  const joined = joinShared(theirs, mine, "me", 1000);

  expect(joined?.groups).toStrictEqual([group("g1", "Pull requests")]);
  expect(joined?.rules[0]?.then.group).toBe("g1");
});

test.each<[string, Shared, Shared]>([
  ["mine was never edited", value({}), value({ changedAt: 0 })],
  ["theirs already lists me", value({ members: ["me"] }), value({ rules: many("h", 1) })],
])("nothing is joined when %s", (_, theirs, mine) => {
  expect(joinShared(theirs, mine, "me", 1000)).toBeNull();
});

test("joining the result again gives nothing to join", () => {
  const mine = value({ rules: many("h", 2) });
  const joined = joinShared(value({ rules: many("a", 2) }), mine, "me", 1000)!;

  expect(joinShared(joined, mine, "me", 2000)).toBeNull();
});

test("joining changes neither value", () => {
  const theirs = value({ groups: [group("t1", "Reviews")], rules: many("a", 2) });
  const mine = value({
    groups: [group("m1", "Reviews")],
    rules: [rule("a0", "home.example", { group: "m1" })],
  });
  const originals = JSON.parse(JSON.stringify({ theirs, mine })) as unknown;

  joinShared(theirs, mine, "me", 1000);

  expect({ theirs, mine }).toStrictEqual(originals);
});

test.each([
  ["freelance then home", ["freelance", "home"]],
  ["home then freelance", ["home", "freelance"]],
])("three profiles joining %s end with the same rules", (_, order) => {
  const own: Record<string, Shared> = {
    freelance: value({ rules: [rule("f", "freelance.example"), rule("s1", "docs.example")] }),
    home: value({ rules: [rule("h", "home.example"), rule("s2", "docs.example")] }),
  };
  let shared = value({ rules: [rule("a", "acme.example")], members: ["acme"] });

  for (const me of order) shared = joinShared(shared, own[me]!, me, 1000)!;

  expect(sites(shared)).toStrictEqual([
    "acme.example",
    "docs.example",
    "freelance.example",
    "home.example",
  ]);
  expect(shared.members?.toSorted()).toStrictEqual(["acme", "freelance", "home"]);
});
