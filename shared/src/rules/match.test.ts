import { expect, test } from "vite-plus/test";
import { newShared, type Condition, type Rule, type Shared, type Then } from "../settings";
import { readRules, type Outcome } from "./match";

const HOUR = 3_600_000;

function rule(id: string, conditions: Condition[], then: Then, rest: Partial<Rule> = {}): Rule {
  return { id, when: "tab", any: false, conditions, then, ...rest };
}

const groups: Shared["groups"] = [
  { id: "g0", name: "Reviews", color: "orange" },
  { id: "g1", name: "Reading", color: "blue" },
];
const read = (...rules: Rule[]) => readRules({ ...newShared(), groups, rules });

test.each<[Condition["look"], string, string, string, boolean]>([
  ["site", "example.com", "https://example.com/", "", true],
  ["site", "example.com", "https://example.com:8443/a", "", true],
  ["site", "localhost", "http://localhost:4100/", "", true],
  ["site", "example.com", "https://docs.example.com/", "", false],
  ["site", "Example.COM", "https://example.com/?q=1", "", true],
  ["site", "example.com", "https://acme.example/?u=https://example.com", "", false],
  ["site", "example.com", "https://me@example.com/", "", true],
  ["site", "[::1]", "http://[::1]:8080/", "", true],
  ["site", "extensions", "about:blank", "", false],
  ["site", "", "https://example.com/", "", false],
  ["address", "acme.example/pay/*", "https://acme.example/pay/471", "", true],
  ["address", "acme.example/PAY/*", "https://Acme.example/pay/471", "", true],
  ["address", "acme.example/pay/*", "https://acme.example/docs/471", "", false],
  ["address", "acme.example/pay/*", "https://acme.example:8443/pay/1", "", false],
  ["address", "acme.example/pay/*", "https://git.acme.example/pay/1", "", false],
  ["address", "https://acme.example/pay/*", "http://acme.example/pay/1", "", true],
  ["address", "https://acme.example/", "https://acme.example/", "", true],
  ["address", "http://acme.example/pay/*", "https://acme.example/pay/1", "", true],
  ["address", "acme.example/*", "https://acme.example/", "", true],
  ["address", "acme.example/", "https://acme.example/", "", true],
  ["address", "acme.example/pay/*", "https://acme.example/", "", false],
  ["address", "localhost:4100", "http://localhost:4100/", "", true],
  ["address", "search.example/?q=*", "https://search.example/?q=jitter", "", true],
  ["address", "search.example/?q=jitter", "https://search.example/?q=jitter&p=2", "", false],
  ["address", "acme.example/*/files", "https://acme.example/a/b/files", "", true],
  ["address", "acme.example/*/files", "https://acme.example/files", "", false],
  ["address", "*pay*471*", "https://acme.example/pay/471", "", true],
  ["address", "*471*pay*", "https://acme.example/pay/471", "", false],
  ["address", "a.example/x*x", "https://a.example/x", "", false],
  ["address", "a.c", "https://abc/", "", false],
  ["address", "*", "https://acme.example/", "", true],
  ["address", "", "https://acme.example/", "", false],
  ["title", "on sale", "https://shop.example/", "Q1 keyboard, On Sale", true],
  ["title", "why?", "https://shop.example/", "Why? Because", true],
  ["title", "on sale", "https://shop.example/on sale", "Q1 keyboard", false],
  ["title", "  ", "https://shop.example/", "Q1  keyboard", false],
  ["address-regex", "PAY/\\d+", "https://acme.example/pay/471", "", true],
  ["address-regex", "^https://", "https://acme.example/", "", true],
  ["address-regex", ":4100", "http://localhost:4100/", "", true],
  ["address-regex", "\\?q=", "https://search.example/?q=jitter", "", true],
  ["address-regex", "//example\\.com", "https://docs.example.com/", "", false],
  ["address-regex", "", "https://acme.example/", "", false],
  ["address-regex", "acme(", "https://acme(.example/", "", false],
  ["address-regex", "(?=acme)", "https://acme.example/", "", false],
  ["address-regex", "(a)\\1", "https://aa.example/", "", false],
  ["title-regex", "^PAY-\\d+", "https://acme.example/", "pay-12 retry", true],
  ["title-regex", "^PAY-\\d+", "https://acme.example/PAY-12", "re PAY-12", false],
  ["title-regex", "", "https://acme.example/", "PAY-12", false],
])("%s %j on %s titled %j matches: %s", (look, value, url, title, matches) => {
  const rules = read(rule("a", [{ look, value }], { pin: true }));

  expect(rules.matches("a", { url, title })).toBe(matches);
});

const page = { url: "https://acme.example/pay/471", title: "Retry backoff" };
const here: Condition[] = [{ look: "site", value: "acme.example" }];
const elsewhere: Condition = { look: "site", value: "docs.example.com" };
const nothing: Outcome = {
  group: null,
  pin: false,
  place: null,
  close: undefined,
  profile: null,
  by: {},
  matched: [],
};
const reviews = groups[0]!;
const reading = groups[1]!;

test.each<[string, Rule[], Partial<Outcome>]>([
  ["no rule matches", [rule("a", [elsewhere], { pin: true })], {}],
  ["a rule has no conditions", [rule("a", [], { pin: true })], {}],
  [
    "one rule sets the group and a lower one the limit",
    [rule("a", here, { group: "g0" }), rule("b", here, { close: HOUR, place: "end" })],
    {
      group: reviews,
      place: "end",
      close: HOUR,
      by: { group: "a", place: "b", close: "b" },
      matched: ["a", "b"],
    },
  ],
  [
    "both set the group and the limit",
    [rule("a", here, { group: "g1", close: null }), rule("b", here, { group: "g0", close: HOUR })],
    { group: reading, close: null, by: { group: "a", close: "a" }, matched: ["a", "b"] },
  ],
  [
    "a pin is above a group rule",
    [rule("a", here, { pin: true }), rule("b", here, { group: "g0", place: "start", close: HOUR })],
    { pin: true, by: { pin: "a" }, matched: ["a", "b"] },
  ],
  [
    "a pin is below a group rule",
    [rule("a", here, { group: "g0", place: "start", close: HOUR }), rule("b", here, { pin: true })],
    { pin: true, by: { pin: "b" }, matched: ["a", "b"] },
  ],
  [
    "conditions are joined by or",
    [rule("a", [elsewhere, ...here], { group: "g0" }, { any: true })],
    { group: reviews, by: { group: "a" }, matched: ["a"] },
  ],
  [
    "conditions are joined by and, and one fails",
    [rule("a", [elsewhere, ...here], { group: "g0" })],
    {},
  ],
  [
    "conditions are joined by and, and both hold",
    [rule("a", [{ look: "title", value: "retry" }, ...here], { group: "g0" })],
    { group: reviews, by: { group: "a" }, matched: ["a"] },
  ],
  [
    "the higher rule names a group that is gone",
    [rule("a", here, { group: "gone" }), rule("b", here, { group: "g1" })],
    { group: reading, by: { group: "b" }, matched: ["a", "b"] },
  ],
  [
    "a link rule is higher than a tab rule",
    [
      rule("l", here, { group: "g1", profile: "Acme" }, { when: "link" }),
      rule("a", here, { group: "g0" }),
    ],
    { group: reviews, by: { group: "a" }, matched: ["a"] },
  ],
])("tabs are settled when %s", (_, rules, expected) => {
  expect(read(...rules).settle(page)).toStrictEqual({ ...nothing, ...expected });
});

test.each<[Rule["when"][], Partial<Outcome>]>([
  [
    ["link", "tab"],
    {
      group: reading,
      close: HOUR,
      profile: "Acme",
      by: { group: "l", profile: "l", close: "a" },
      matched: ["l", "a"],
    },
  ],
  [
    ["tab", "link"],
    {
      group: reviews,
      close: HOUR,
      profile: "Acme",
      by: { group: "a", profile: "l", close: "a" },
      matched: ["a", "l"],
    },
  ],
])("kinds %j are checked in that order", (kinds, expected) => {
  const rules = read(
    rule("a", here, { group: "g0", close: HOUR }),
    rule("l", here, { group: "g1", profile: "Acme" }, { when: "link" }),
  );

  expect(rules.settle(page, kinds)).toStrictEqual({ ...nothing, ...expected });
});

test("asking about a rule that isn't there matches nothing", () => {
  expect(read().matches("gone", page)).toBe(false);
});

const both = [
  rule("a", here, { group: "g0", close: HOUR }),
  rule("l", here, { group: "g1", profile: "Acme" }, { when: "link" }),
];
const asTab: Partial<Outcome> = {
  group: reviews,
  close: HOUR,
  by: { group: "a", close: "a" },
  matched: ["a"],
};
const asLink: Partial<Outcome> = {
  group: reading,
  close: HOUR,
  profile: "Acme",
  by: { group: "l", profile: "l", close: "a" },
  matched: ["l", "a"],
};

test.each<[boolean, boolean, Partial<Outcome>]>([
  [true, true, asLink],
  [false, true, asTab],
  [true, false, asTab],
  [false, false, asTab],
])("with links on %s, a tab from another app %s is settled", (linksOn, fromApp, expected) => {
  const rules = readRules({ ...newShared(), groups, rules: both }, linksOn);

  expect(rules.settle({ ...page, fromApp })).toStrictEqual({ ...nothing, ...expected });
});

test("link handling is off unless asked for", () => {
  expect(read(...both).settle({ ...page, fromApp: true })).toStrictEqual({ ...nothing, ...asTab });
});

test.each<[string, Then, Partial<Outcome>]>([
  [
    "only names a profile",
    { profile: "Acme" },
    { profile: "Acme", by: { profile: "l" }, matched: [] },
  ],
  ["only sets a group", { group: "g1" }, { group: reading, by: { group: "l" }, matched: ["l"] }],
  [
    "names a profile and says never close",
    { profile: "Acme", close: null },
    { profile: "Acme", close: null, by: { profile: "l", close: "l" }, matched: ["l"] },
  ],
])("a link rule that %s", (_, then, expected) => {
  const link = rule("l", here, then, { when: "link" });
  const rules = readRules({ ...newShared(), groups, rules: [link] }, true);

  expect(rules.settle({ ...page, fromApp: true })).toStrictEqual({ ...nothing, ...expected });
});

const untitled = { ...page, title: "", fromApp: true };
const emptyTitle: Condition[] = [{ look: "title-regex", value: "^$" }];

test.each<Then>([{ group: "g0" }, { pin: true }, { close: HOUR }])(
  "a link rule for an empty title never gives %j",
  (then) => {
    const link = rule("l", emptyTitle, then, { when: "link" });
    const rules = readRules({ ...newShared(), groups, rules: [link] }, true);

    expect(rules.matches("l", untitled)).toBe(false);
    expect(rules.settle(untitled)).toStrictEqual(nothing);
  },
);

test("a tab rule for an empty title matches a page without one", () => {
  expect(read(rule("a", emptyTitle, { pin: true })).matches("a", untitled)).toBe(true);
});
