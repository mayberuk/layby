import { describe, expect, test } from "vite-plus/test";
import { newShared, type Rule, type RuleGroup, type Shared, type Then } from "../settings";
import { applyEdit, isEmptyRule, patternFrom, type Edit } from "./edit";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function rule(id: string, then: Then, when: Rule["when"] = "tab", value = "acme.example"): Rule {
  return { id, when, any: false, conditions: [{ look: "site", value }], then };
}

const copy = <T>(value: T) => JSON.parse(JSON.stringify(value)) as T;

const reviews: RuleGroup = { id: "g0", name: "Reviews", color: "orange" };
const reading: RuleGroup = { id: "g1", name: "Reading", color: "blue" };
const errands: RuleGroup = { id: "g2", name: "Errands", color: "pink" };
const a = rule("a", { group: "g0" });
const link = rule("l", { profile: "Acme" }, "link");
const b = rule("b", { group: "g1" });
const c = rule("c", { close: DAY });

const before: Shared = {
  changedAt: 100,
  rules: [a, link, b, c],
  groups: [reviews, reading],
  order: ["g0", "g1", "other", "dormant"],
  dormantAfter: 12 * HOUR,
  closeAfter: 3 * DAY,
  linksJoinGroup: false,
};

const fresh = rule("n", { close: HOUR });
const errand = rule("n", { group: "g2" });
const changedB = rule("b", { group: "g0", place: "end" });

test.each<[string, Edit, Partial<Shared>]>([
  [
    "edits made together are one change",
    {
      type: "batch",
      edits: [
        { type: "delete-rule", id: "a" },
        { type: "rename-group", id: "g1", name: "Later" },
      ],
    },
    { rules: [link, b, c], groups: [reviews, { ...reading, name: "Later" }] },
  ],
  [
    "a new rule goes to the top",
    { type: "save-rule", rule: fresh },
    { rules: [fresh, a, link, b, c] },
  ],
  [
    "a saved rule keeps its place",
    { type: "save-rule", rule: changedB },
    { rules: [a, link, changedB, c] },
  ],
  [
    "a new group goes just before other tabs",
    { type: "save-rule", rule: errand, group: { ...errands, name: " Errands " } },
    {
      rules: [errand, a, link, b, c],
      groups: [reviews, reading, errands],
      order: ["g0", "g1", "g2", "other", "dormant"],
    },
  ],
  [
    "a new group with a taken name is the group that has it",
    { type: "save-rule", rule: errand, group: { ...errands, name: "Reading " } },
    { rules: [rule("n", { group: "g1" }), a, link, b, c] },
  ],
  [
    "a pinning rule keeps only the pin and the profile",
    {
      type: "save-rule",
      rule: rule("n", { group: "g0", pin: true, place: "end", close: null, profile: "Home" }),
    },
    { rules: [rule("n", { pin: true, profile: "Home" }), a, link, b, c] },
  ],
  [
    "a rule doesn't keep a group that is missing",
    { type: "save-rule", rule: rule("n", { group: "gone", close: HOUR }) },
    { rules: [fresh, a, link, b, c] },
  ],
  ["a rule is deleted", { type: "delete-rule", id: "b" }, { rules: [a, link, c] }],
  [
    "a rule moves down past the next of its kind",
    { type: "move-rule", id: "a", by: 1 },
    { rules: [link, b, a, c] },
  ],
  [
    "a rule moves up past the next of its kind",
    { type: "move-rule", id: "b", by: -1 },
    { rules: [b, a, link, c] },
  ],
  [
    "pinning a site adds a rule at the top",
    { type: "pin-site", id: "p", site: "calendar.example" },
    { rules: [rule("p", { pin: true }, "tab", "calendar.example"), a, link, b, c] },
  ],
  [
    "a group is renamed",
    { type: "rename-group", id: "g0", name: " Pull requests " },
    { groups: [{ ...reviews, name: "Pull requests" }, reading] },
  ],
  [
    "a name that only starts with Dormant is allowed",
    { type: "rename-group", id: "g0", name: "Dormant tickets" },
    { groups: [{ ...reviews, name: "Dormant tickets" }, reading] },
  ],
  [
    "renaming to a taken name joins the groups in rules and order",
    { type: "rename-group", id: "g0", name: " Reading " },
    {
      rules: [rule("a", { group: "g1" }), link, b, c],
      groups: [reading],
      order: ["g1", "other", "dormant"],
    },
  ],
  [
    "the order has each group once and nothing unknown",
    { type: "order", order: ["dormant", "g1", "gone", "g1", "other"] },
    { order: ["dormant", "g1", "g0", "other"] },
  ],
  [
    "an order without other tabs or dormant gets both",
    { type: "order", order: ["g1", "g0"] },
    { order: ["g1", "g0", "other", "dormant"] },
  ],
  [
    "a closing limit below dormant moves up",
    { type: "limits", dormantAfter: 12 * HOUR, closeAfter: 2 * HOUR },
    { closeAfter: DAY },
  ],
  [
    "a closing limit equal to dormant moves up",
    { type: "limits", dormantAfter: DAY, closeAfter: DAY },
    { dormantAfter: DAY, closeAfter: 3 * DAY },
  ],
  [
    "no limit is above dormant after 2 weeks",
    { type: "limits", dormantAfter: 14 * DAY, closeAfter: 3 * DAY },
    { dormantAfter: 14 * DAY, closeAfter: null },
  ],
  [
    "any closing limit stands when tabs never go dormant",
    { type: "limits", dormantAfter: null, closeAfter: 20 * MINUTE },
    { dormantAfter: null, closeAfter: 20 * MINUTE },
  ],
  [
    "closing can be never",
    { type: "limits", dormantAfter: 12 * HOUR, closeAfter: null },
    { closeAfter: null },
  ],
  [
    "a chip goes before another",
    { type: "move-chip", id: "g1", before: "g0" },
    { order: ["g1", "g0", "other", "dormant"] },
  ],
  [
    "a chip goes last",
    { type: "move-chip", id: "g0", before: null },
    { order: ["g1", "other", "dormant", "g0"] },
  ],
  [
    "one limit leaves the other",
    { type: "limits", closeAfter: 14 * DAY },
    { closeAfter: 14 * DAY },
  ],
  ["links join the group", { type: "links-join", on: true }, { linksJoinGroup: true }],
])("%s", (_, edit, changes) => {
  const original = copy(before);

  expect(applyEdit(before, edit, 1000)).toStrictEqual({ ...before, ...changes, changedAt: 1000 });
  expect(before).toStrictEqual(original);
});

test.each<[string, Edit]>([
  ["saving a rule as it was", { type: "save-rule", rule: copy(b) }],
  [
    "saving a rule with no condition value",
    { type: "save-rule", rule: rule("n", { pin: true }, "tab", " ") },
  ],
  ["saving a rule with nothing to do", { type: "save-rule", rule: rule("a", {}) }],
  [
    "saving a rule whose only group is missing",
    { type: "save-rule", rule: rule("n", { group: "gone" }) },
  ],
  [
    "a new group with no name",
    { type: "save-rule", rule: errand, group: { ...errands, name: " " } },
  ],
  [
    "a new group called Dormant",
    { type: "save-rule", rule: errand, group: { ...errands, name: "Dormant" } },
  ],
  ["deleting an unknown rule", { type: "delete-rule", id: "gone" }],
  ["moving the top rule up", { type: "move-rule", id: "a", by: -1 }],
  ["moving the bottom rule down", { type: "move-rule", id: "c", by: 1 }],
  ["moving the only link rule", { type: "move-rule", id: "l", by: 1 }],
  ["moving an unknown rule", { type: "move-rule", id: "gone", by: 1 }],
  ["pinning no site", { type: "pin-site", id: "p", site: "" }],
  ["no edits together", { type: "batch", edits: [] }],
  ["renaming to the same name", { type: "rename-group", id: "g0", name: " Reviews " }],
  ["renaming to nothing", { type: "rename-group", id: "g0", name: "  " }],
  ["renaming to Dormant", { type: "rename-group", id: "g0", name: "Dormant" }],
  ["renaming to Dormant with a number", { type: "rename-group", id: "g0", name: " Dormant 3 " }],
  ["renaming an unknown group", { type: "rename-group", id: "gone", name: "Orders" }],
  ["the same order", { type: "order", order: ["g0", "g1", "other", "dormant"] }],
  ["the same limits", { type: "limits", dormantAfter: 12 * HOUR, closeAfter: 3 * DAY }],
  ["links join left off", { type: "links-join", on: false }],
  ["a chip already before the other", { type: "move-chip", id: "g0", before: "g1" }],
  ["moving an unknown chip", { type: "move-chip", id: "gone", before: "g0" }],
  ["a chip before an unknown one", { type: "move-chip", id: "g0", before: "gone" }],
])("%s changes nothing", (_, edit) => {
  expect(applyEdit(before, edit, 1000)).toBe(before);
});

test.each([
  [1000, 1000],
  [101, 101],
  [100, 101],
  [5, 101],
])("an edit made at %i over a change at 100 is stamped %i", (now, changedAt) => {
  expect(applyEdit(before, { type: "links-join", on: true }, now).changedAt).toBe(changedAt);
});

test.each<[string, Rule, boolean]>([
  ["a condition and an action", rule("a", { pin: true }), false],
  ["never close as its action", rule("a", { close: null }), false],
  ["no conditions", { ...rule("a", { pin: true }), conditions: [] }, true],
  ["only blank values", rule("a", { pin: true }, "tab", "  "), true],
  ["nothing to do", rule("a", {}), true],
])("a rule with %s is empty: %3$s", (_, value, empty) => {
  expect(isEmptyRule(value)).toBe(empty);
});

test.each([
  [
    "https://gitlab.acme.example/pay/471",
    "gitlab.acme.example/pay/*",
    "gitlab.acme.example/pay/471",
  ],
  [
    "https://docs.example.com/v2/retry-design",
    "docs.example.com/*/retry-design",
    "docs.example.com/v2/retry-design",
  ],
  ["https://search.example/?q=jitter", "search.example/*", "search.example/?q=jitter"],
  ["http://localhost:4100/", "localhost:4100", "localhost:4100"],
])("the pattern made from %s is %s", (url, value, example) => {
  expect(patternFrom(url)).toStrictEqual({ look: "address", value, example });
});

describe("settings edits", () => {
  const start = { ...newShared(), members: ["a"] };

  test("switching closing off is kept, and on again is the same as never set", () => {
    const off = applyEdit(start, { type: "switches", closesUnused: false }, 1);
    expect(off.closesUnused).toBe(false);
    expect(off.closesDuplicates).toBeUndefined();
    const on = applyEdit(off, { type: "switches", closesUnused: true }, 2);
    expect(on.closesUnused).toBeUndefined();
  });

  test("any other link goes to a profile, or back to the one used last", () => {
    const home = applyEdit(start, { type: "other-link", profile: "home" }, 1);
    expect(home.otherLink).toBe("home");
    expect(applyEdit(home, { type: "other-link", profile: null }, 2).otherLink).toBeUndefined();
  });

  test("changing one snooze time keeps the usual others", () => {
    const later = applyEdit(start, { type: "snooze-times", times: { morning: 10 } }, 1);
    expect(later.snooze).toEqual({ morning: 10, afternoon: 14, evening: 18, tonight: 20 });
  });

  test("restoring a file replaces the rules, keeps the members and counts as a later change", () => {
    const file = { ...newShared(), closeAfter: null, members: ["elsewhere"] };
    const restored = applyEdit({ ...start, changedAt: 9 }, { type: "restore", shared: file }, 5);
    expect(restored.closeAfter).toBeNull();
    expect(restored.members).toEqual(["a"]);
    expect(restored.changedAt).toBe(10);
  });
});
