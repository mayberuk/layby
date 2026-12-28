import {
  applyEdit,
  newShared,
  type Condition,
  type Rule,
  type RuleGroup,
  type Then,
} from "@layby/shared";
import { describe, expect, test } from "vite-plus/test";
import {
  addAction,
  addCondition,
  blankDraft,
  changeAction,
  changeCondition,
  changeKind,
  chooseGroup,
  draftFromTab,
  isUntouched,
  nameGroup,
  openActions,
  partsOf,
  removeAction,
  removeCondition,
  renameGroup,
  togglePart,
  type Draft,
} from "./draft";

const site: Condition = { look: "site", value: "a.example" };
const title: Condition = { look: "title", value: "invoice" };
const draft = (then: Then, conditions = [site]): Draft => ({
  isNew: false,
  rule: { id: "r1", when: "tab", any: false, conditions, then },
});
const reading: RuleGroup = { id: "g1", name: "Reading", color: "orange" };

test("conditions are added, changed and removed by place", () => {
  const added = addCondition(draft({}, [site]));
  expect(added.rule.conditions).toEqual([site, { look: "title", value: "" }]);
  expect(changeCondition(added, 1, { value: "invoice" }).rule.conditions).toEqual([site, title]);
  expect(changeCondition(added, 0, { look: "title" }).rule.conditions).toEqual([
    { look: "title", value: "a.example" },
    { look: "title", value: "" },
  ]);
  expect(removeCondition(draft({}, [site, title]), 0).rule.conditions).toEqual([title]);
});

test("a condition added to a link rule looks at the site", () => {
  const link = changeKind(draft({}), "link", "here");
  expect(addCondition(link).rule.conditions).toEqual([site, { look: "site", value: "" }]);
});

describe("actions", () => {
  test.each([
    ["group", { group: "" }],
    ["place", { place: "end" }],
    ["close", { close: 259_200_000 }],
    ["keep", { close: null }],
  ] as const)("adding %s keeps the others", (action, added) => {
    expect(addAction(draft({ pin: undefined }), action).rule.then).toEqual(added);
  });

  test("pinning removes the other actions and the group being made", () => {
    const busy = { ...draft({ group: "g2", place: "start", close: null }), group: reading };
    expect(addAction(busy, "pin")).toStrictEqual(draft({ pin: true }));
  });

  test("pinning a link rule keeps its profile through save", () => {
    const link: Draft = {
      isNew: false,
      rule: {
        id: "r1",
        when: "link",
        any: false,
        conditions: [site],
        then: { profile: "acme", close: null },
      },
    };
    const pinned = addAction(link, "pin");
    const expected: Rule = {
      id: "r1",
      when: "link",
      any: false,
      conditions: [site],
      then: { pin: true, profile: "acme" },
    };
    expect(pinned.rule).toStrictEqual(expected);
    expect(applyEdit(newShared(), { type: "save-rule", rule: pinned.rule }, 1).rules).toStrictEqual(
      [expected],
    );
  });

  test("a pinned link can drop, add and change its profile", () => {
    const link = changeKind(draft({ pin: true }), "link", "here");
    const removed = removeAction(link, "profile");
    expect(removed.rule.then).toStrictEqual({ pin: true });
    expect(openActions(removed.rule, true)).toStrictEqual(["profile"]);
    const added = addAction(removed, "profile", "here");
    expect(added.rule.then).toStrictEqual({ pin: true, profile: "here" });
    expect(openActions(added.rule, true)).toStrictEqual([]);
    expect(changeAction(added, { profile: "acme" }).rule.then).toStrictEqual({
      pin: true,
      profile: "acme",
    });
  });

  test("a tab cannot add a profile action", () => {
    const tab = draft({ group: "g1" });
    expect(openActions(tab.rule, true)).toStrictEqual(["pin", "place", "close", "keep"]);
    expect(addAction(tab, "profile", "here")).toStrictEqual(tab);
  });

  test("a link without profiles can't add a profile action", () => {
    const link: Draft = {
      isNew: false,
      rule: { id: "r1", when: "link", any: false, conditions: [site], then: { pin: true } },
    };
    expect(openActions(link.rule)).toStrictEqual([]);
    expect(addAction(link, "profile")).toStrictEqual(link);
  });

  test("place and time are changed", () => {
    const before = draft({ place: "end", close: 1 });
    expect(changeAction(before, { place: "start" }).rule.then).toEqual({
      place: "start",
      close: 1,
    });
    expect(changeAction(before, { close: 7_200_000 }).rule.then).toEqual({
      place: "end",
      close: 7_200_000,
    });
  });

  const all: Then = { group: "g1", place: "end", close: 5 };
  test.each([
    ["group", { place: "end", close: 5 }],
    ["place", { group: "g1", close: 5 }],
    ["close", { group: "g1", place: "end" }],
    ["keep", { group: "g1", place: "end" }],
  ] as const)("removing %s takes only that", (action, left) => {
    expect(removeAction(draft(all), action).rule.then).toStrictEqual(left);
  });

  test("removing pin unpins, and removing the group drops the one being made", () => {
    expect(removeAction(draft({ pin: true }), "pin").rule.then).toStrictEqual({});
    expect(removeAction({ ...draft(all), group: reading }, "group").group).toBeUndefined();
  });

  test.each([
    [{}, ["group", "pin", "place", "close", "keep"]],
    [{ group: "" }, ["pin", "place", "close", "keep"]],
    [{ place: "end" }, ["group", "pin", "close", "keep"]],
    [{ close: 7_200_000 }, ["group", "pin", "place"]],
    [{ close: null }, ["group", "pin", "place"]],
    [{ pin: true }, []],
  ] satisfies [Then, string[]][])("after %o can add %o", (then, open) => {
    expect(openActions(draft(then).rule)).toEqual(open);
  });
});

describe("switching what starts a rule", () => {
  const address: Condition = { look: "address", value: "a.example/pay/*" };
  const tab = draft({ group: "g1", place: "start", close: null }, [site, address]);
  const link: Draft = {
    isNew: false,
    rule: {
      id: "r1",
      when: "link",
      any: false,
      conditions: [site, address],
      then: { group: "g1", place: "start", close: null, profile: "here" },
    },
  };

  test("a link gets the first profile and keeps the other actions and conditions", () => {
    expect(changeKind(tab, "link", "here")).toStrictEqual(link);
    expect(openActions(link.rule, true)).toStrictEqual(["pin"]);
  });

  test.each([
    ["title", "address"],
    ["title-regex", "address-regex"],
  ] as const)("a link turns %s into %s and keeps the value", (look, instead) => {
    const before = draft({}, [{ look, value: "invoice" }, site]);
    expect(changeKind(before, "link", "here").rule.conditions).toEqual([
      { look: instead, value: "invoice" },
      site,
    ]);
  });

  test("a tab drops only the profile action", () => {
    expect(changeKind(link, "tab", "here")).toStrictEqual(tab);
  });

  test("a rule can't switch to a link without a profile to offer", () => {
    expect(changeKind(tab, "link")).toStrictEqual(tab);
  });

  test("editing a different action keeps the missing profile through save", () => {
    const gone: Rule = { ...link.rule, then: { profile: "gone" } };
    const saved = { ...newShared(), rules: [gone] };
    const edited = changeAction({ isNew: false, rule: gone }, { close: null });
    expect(applyEdit(saved, { type: "save-rule", rule: edited.rule }, 1).rules).toStrictEqual([
      { ...gone, then: { profile: "gone", close: null } },
    ]);
  });
});

describe("address parts", () => {
  const address: Condition = {
    look: "address",
    value: "gitlab.acme.example/pay/*",
    example: "gitlab.acme.example/pay/471",
  };

  test("show each part of the example, and which match anything", () => {
    expect(partsOf(address)).toEqual([
      { text: "gitlab.acme.example", any: false },
      { text: "pay", any: false },
      { text: "471", any: true },
    ]);
  });

  test.each([
    ["typed to something else", { value: "gitlab.acme.example/bill/*" }],
    ["shorter than the example", { value: "gitlab.acme.example/*" }],
    ["not an address condition", { look: "title" as const }],
    ["without an example", { example: undefined }],
  ])("are hidden when %s", (_, change) => {
    expect(partsOf({ ...address, ...change })).toBeNull();
  });

  test("pressing a part matches anything there, and pressing again puts it back", () => {
    const before = draft({}, [site, address]);
    const pressed = togglePart(before, 1, 1);
    expect(pressed.rule.conditions[1]?.value).toBe("gitlab.acme.example/*/*");
    expect(togglePart(pressed, 1, 1).rule.conditions[1]?.value).toBe("gitlab.acme.example/pay/*");
    expect(togglePart(before, 1, 2).rule.conditions[1]?.value).toBe("gitlab.acme.example/pay/471");
  });
});

test("a rule from a tab matches anything where the address has a number", () => {
  expect(draftFromTab("https://gitlab.acme.example/pay/471?tab=2", "new")).toStrictEqual({
    isNew: true,
    rule: {
      id: "new",
      when: "tab",
      any: false,
      conditions: [
        {
          look: "address",
          value: "gitlab.acme.example/pay/*",
          example: "gitlab.acme.example/pay/471?tab=2",
        },
      ],
      then: { group: "", close: 259_200_000 },
    },
  } satisfies { isNew: boolean; rule: Rule });
});

test("a blank rule asks for a site and a group", () => {
  expect(blankDraft("new")).toStrictEqual({
    isNew: true,
    rule: {
      id: "new",
      when: "tab",
      any: false,
      conditions: [{ look: "site", value: "" }],
      then: { group: "" },
    },
  });
});

test("a blank link rule asks for a site and starts with the first profile", () => {
  expect(blankDraft("new", "here")).toStrictEqual({
    isNew: true,
    rule: {
      id: "new",
      when: "link",
      any: false,
      conditions: [{ look: "site", value: "" }],
      then: { profile: "here" },
    },
  });
});

describe("groups", () => {
  test("choosing one that exists makes nothing", () => {
    const making = { ...draft({ group: "n" }), group: { ...reading, id: "n" } };
    expect(chooseGroup(making, "g1", [reading])).toStrictEqual(draft({ group: "g1" }));
  });

  test("a new group takes the first colour not in use", () => {
    const used: RuleGroup[] = [reading, { id: "g2", name: "Errands", color: "blue" }];
    const made = chooseGroup(draft({ group: "" }), "n", used);
    expect(made.rule.then.group).toBe("n");
    expect(made.group).toEqual({ id: "n", name: "", color: "purple" });
    expect(nameGroup(made, "Bills").group).toEqual({ id: "n", name: "Bills", color: "purple" });
  });

  test("renaming keeps the group's id and colour", () => {
    const renaming = renameGroup(draft({ group: "g1" }), [reading]);
    expect(nameGroup(renaming, "Later").renamed).toEqual([{ ...reading, name: "Later" }]);
    expect(reading.name).toBe("Reading");
  });

  const errands: RuleGroup = { id: "g2", name: "Errands", color: "blue" };
  const used = [reading, errands];
  const later = { ...reading, name: "Later" };
  const renamedReading = () => nameGroup(renameGroup(draft({ group: "g1" }), used), "Later");

  test("a rename is kept whatever the rule does next", () => {
    const renamed = renamedReading();
    const made = chooseGroup(renamed, "n", used);

    for (const next of [
      chooseGroup(renamed, "g2", used),
      made,
      nameGroup(made, "Bills"),
      removeAction(renamed, "group"),
      addAction(renamed, "pin"),
    ]) {
      expect(next.renamed).toEqual([later]);
    }
    expect(nameGroup(made, "Bills").group?.name).toBe("Bills");
  });

  test("renaming a second group keeps the first", () => {
    const second = renameGroup(chooseGroup(renamedReading(), "g2", used), used);
    const both = nameGroup(second, "Chores");
    expect(both.renamed).toEqual([later, { ...errands, name: "Chores" }]);

    const again = renameGroup(chooseGroup(both, "g1", used), used);
    expect(again.renamed).toEqual(both.renamed);
  });

  test("there is nothing to name or rename until a group is chosen", () => {
    const none = draft({ group: "" });
    expect(renameGroup(none, [reading])).toBe(none);
    expect(nameGroup(none, "Bills")).toBe(none);
  });
});

describe("a draft is untouched", () => {
  const opened = draft({ group: "g1" });
  const other = { ...reading, name: "Papers" };

  test.each<[string, Draft, boolean]>([
    ["as it was opened", opened, true],
    ["with a value typed and put back", changeCondition(opened, 0, { value: "a.example" }), true],
    ["with a group's name opened and left", renameGroup(opened, [reading]), true],
    ["with another value", changeCondition(opened, 0, { value: "b.example" }), false],
    ["with another action", addAction(opened, "keep"), false],
    ["with its group renamed", { ...opened, renamed: [other] }, false],
    ["with a group being made", chooseGroup(opened, "g2", [reading]), false],
    ["when it's a new rule", { ...opened, isNew: true }, false],
  ])("%s: %s", (_, now, expected) => {
    expect(isUntouched(now, opened, [reading])).toBe(expected);
  });
});
