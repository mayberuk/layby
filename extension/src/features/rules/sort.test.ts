import { newShared, readRules, type Rule, type RuleGroup, type Shared } from "@layby/shared";
import { afterAll, beforeAll, describe, expect, test, vi } from "vite-plus/test";
import type { Step } from "../../tabs/arrange";
import type { Group, OpenTab } from "../../tabs/saved-tab";
import { sort } from "./sort";

const OWN = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const ELM = "https://elm.example/";

const work: RuleGroup = { id: "g-work", name: "Work", color: "blue" };
const trees: RuleGroup = { id: "g-trees", name: "Trees", color: "green" };

const inWork: Group = { id: 71, title: "Work", color: "blue", collapsed: false };
const inTrees: Group = { id: 72, title: "Trees", color: "green", collapsed: false };
const inTrip: Group = { id: 73, title: "Trip", color: "pink", collapsed: false };

/** In a group that Layby put it in. */
const by = (group: Group): Partial<OpenTab> => ({ group, putIn: group.title });

const site = (value: string) => ({ look: "site" as const, value });
const rule = (id: string, sites: string[], then: Rule["then"]): Rule => ({
  id,
  when: "tab",
  any: true,
  conditions: sites.map(site),
  then,
});

const acmeToWork = rule("acme", ["acme.example"], { group: work.id });
const treesTogether = rule("trees", ["birch.example", "cedar.example"], { group: trees.id });
const pinElm = rule("elm", ["elm.example"], { pin: true });

const sharing = (...rules: Rule[]): Shared => ({ ...newShared(), rules, groups: [work, trees] });
const usual = sharing(acmeToWork, treesTogether, pinElm);

const tab = (tabId: number, url: string, more: Partial<OpenTab> = {}): OpenTab => ({
  key: `k${tabId}`,
  version: 1,
  url,
  title: "A page",
  windowId: 1,
  index: tabId,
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
  state: "open",
  tabId,
  leaving: null,
  moving: false,
  notBefore: null,
  ...more,
});

const newGroup = ({ name, color }: RuleGroup, windowId = 1) => ({
  title: name,
  color,
  collapsed: false,
  windowId,
});

const steps = (tabs: OpenTab[], shared = usual) => sort(tabs, shared, readRules(shared));

/** What Chrome makes of the steps, as far as pins and groups go. */
function taken(tabs: OpenTab[], wanted: Step[]): OpenTab[] {
  let after = tabs;
  let lastId = 900;
  const change = (ids: number[], more: Partial<OpenTab>) => {
    after = after.map((each) => (ids.includes(each.tabId) ? { ...each, ...more } : each));
  };
  for (const step of wanted) {
    if (step.do === "pin") {
      const { tabId, pinned } = step;
      change([tabId], { pinned, group: null, putIn: undefined, pinnedBy: pinned ? "rule" : null });
    } else if (step.do === "ungroup") {
      change(step.tabIds, { group: null, putIn: undefined });
    } else if (step.do === "group" && typeof step.into === "number") {
      const group = after.find((each) => each.group?.id === step.into)?.group;
      if (!group) throw new Error(`Group ${step.into} has gone.`);
      change(step.tabIds, by(group));
    } else if (step.do === "group" && typeof step.into === "object") {
      const { title, color, collapsed } = step.into;
      change(step.tabIds, by({ id: ++lastId, title, color, collapsed }));
    } else if (step.do === "set-group") {
      const { groupId, title } = step;
      after = after.map((each) =>
        each.group?.id === groupId && title !== undefined
          ? { ...each, ...by({ ...each.group, title }) }
          : each,
      );
    } else {
      throw new Error(`Sorting never needs "${step.do}".`);
    }
  }
  return after;
}

beforeAll(() => {
  vi.stubGlobal("chrome", {
    runtime: { getURL: (path: string) => `${OWN}/${path.replace(/^\//, "")}` },
  });
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe("a tab that is left alone", () => {
  const all = sharing(rule("everything", ["acme.example"], { group: work.id }), {
    ...rule("titled", [], { group: work.id }),
    conditions: [{ look: "title", value: "page" }],
  });

  test.each([
    ["one the person moved", tab(1, ACME, { movedByHand: true })],
    ["one they moved into a group", tab(1, ACME, { movedByHand: true, group: inTrees })],
    ["one they unpinned", tab(1, ELM, { movedByHand: true })],
    ["a dormant one", tab(1, ACME, { dormant: true })],
    ["the Rules page", tab(1, `${OWN}/rules.html`)],
    ["the Rules page with something open", tab(1, `${OWN}/rules.html#rule=a`)],
    ["a new tab", tab(1, "chrome://newtab/")],
    ["a new tab by its other address", tab(1, "chrome://new-tab-page/")],
    ["an empty page", tab(1, "about:blank")],
    ["one whose address isn't known yet", tab(1, "")],
  ])("%s", (_, alone) => {
    expect(steps([alone], sharing(...all.rules, pinElm))).toEqual([]);
  });

  test("but another extension's page is sorted like any other", () => {
    const other = tab(1, "chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba/rules.html");
    expect(steps([other], all)).toEqual([{ do: "group", tabIds: [1], into: newGroup(work) }]);
  });

  test("a new tab page stays in the group it was opened in", () => {
    expect(steps([tab(1, "chrome://newtab/", { group: inWork })])).toEqual([]);
  });
});

describe("pinning", () => {
  test.each([
    ["alone", {}],
    ["in a group of Layby's", by(inWork)],
  ])("a tab that is %s is pinned when its rule says so", (_, more) => {
    expect(steps([tab(1, ELM, more)])).toEqual([{ do: "pin", tabId: 1, pinned: true }]);
  });

  test.each([
    ["by the rule", "rule"],
    ["by the person", "person"],
    ["by the person in Chrome", null],
  ] as const)("one already pinned %s needs nothing", (_, pinnedBy) => {
    expect(steps([tab(1, ELM, { pinned: true, pinnedBy })])).toEqual([]);
  });

  test("one a rule pinned is unpinned when no rule pins it now", () => {
    expect(steps([tab(1, CEDAR, { pinned: true, pinnedBy: "rule" })], sharing())).toEqual([
      { do: "pin", tabId: 1, pinned: false },
    ]);
  });

  test("one a rule pinned goes to its group when a rule groups it now", () => {
    expect(steps([tab(1, ACME, { pinned: true, pinnedBy: "rule" })])).toEqual([
      { do: "pin", tabId: 1, pinned: false },
      { do: "group", tabIds: [1], into: newGroup(work) },
    ]);
  });

  test.each([["person"], [null]] as const)(
    "one the person pinned stays pinned, whatever its group (pinned by %s)",
    (pinnedBy) => {
      expect(steps([tab(1, ACME, { pinned: true, pinnedBy })])).toEqual([]);
    },
  );
});

describe("grouping", () => {
  test("a tab joins the group of that name in its window", () => {
    const tabs = [tab(1, ACME, { group: inWork }), tab(2, CEDAR), tab(3, ACME)];
    expect(steps(tabs, sharing(acmeToWork))).toEqual([{ do: "group", tabIds: [3], into: 71 }]);
  });

  test("the group may be one that only holds tabs the person put there", () => {
    const tabs = [tab(1, CEDAR, { group: inWork, movedByHand: true }), tab(2, ACME)];
    expect(steps(tabs)).toEqual([{ do: "group", tabIds: [2], into: 71 }]);
  });

  test("several tabs for one new group go in one step, in the order of the tab bar", () => {
    const tabs = [
      tab(1, CEDAR, { index: 3 }),
      tab(2, ACME, { index: 1 }),
      tab(3, BIRCH, { index: 0 }),
    ];
    expect(steps(tabs)).toEqual([
      { do: "group", tabIds: [3, 1], into: newGroup(trees) },
      { do: "group", tabIds: [2], into: newGroup(work) },
    ]);
  });

  test("a tab Layby put in another group goes to its own, and one of the person's stays", () => {
    const tabs = [
      tab(1, BIRCH, by(inTrees)),
      tab(2, ACME, by(inTrees)),
      tab(3, ACME, { group: inTrip }),
      tab(4, ELM, { group: inTrip, movedByHand: true }),
    ];
    expect(steps(tabs)).toEqual([{ do: "group", tabIds: [2], into: newGroup(work) }]);
  });

  test("a group the person gave another colour is still the group", () => {
    const recoloured = { ...inWork, color: "red" };
    const tabs = [tab(1, ACME, { group: recoloured }), tab(2, ACME)];
    expect(steps(tabs)).toEqual([{ do: "group", tabIds: [2], into: 71 }]);
  });

  test("two windows each have their own group, and no tab changes window", () => {
    const tabs = [
      tab(1, ACME, { group: inWork }),
      tab(2, ACME),
      tab(3, ACME, { windowId: 2 }),
      tab(4, ACME, { windowId: 2 }),
    ];
    expect(steps(tabs)).toEqual([
      { do: "group", tabIds: [2], into: 71 },
      { do: "group", tabIds: [3, 4], into: newGroup(work, 2) },
    ]);
  });

  test("two tabs that swap groups both end in the right one", () => {
    const tabs = [tab(1, ACME, by(inTrees)), tab(2, BIRCH, by(inWork))];
    // The first leaves Trees empty, so Chrome drops it and the second needs a new one.
    expect(steps(tabs)).toEqual([
      { do: "group", tabIds: [1], into: 71 },
      { do: "group", tabIds: [2], into: newGroup(trees) },
    ]);
  });

  test("a group whose only tab is being pinned can't be joined", () => {
    const tabs = [tab(1, ELM, by(inWork)), tab(2, ACME)];
    expect(steps(tabs)).toEqual([
      { do: "pin", tabId: 1, pinned: true },
      { do: "group", tabIds: [2], into: newGroup(work) },
    ]);
  });
});

describe("a tab that joined a group through a link", () => {
  test("stays in it, though no rule groups it", () => {
    expect(steps([tab(1, CEDAR, { joined: work.id, ...by(inWork) })], sharing(acmeToWork))).toEqual(
      [],
    );
  });

  test("goes to it when it isn't there, as after being reopened", () => {
    const tabs = [
      tab(1, ACME, { group: inWork }),
      tab(2, "https://fir.example/", { joined: work.id }),
    ];
    expect(steps(tabs)).toEqual([{ do: "group", tabIds: [2], into: 71 }]);
  });

  test("goes to the group of a rule that has one", () => {
    expect(steps([tab(1, BIRCH, { joined: work.id, ...by(inWork) })])).toEqual([
      { do: "group", tabIds: [1], into: newGroup(trees) },
    ]);
  });

  test("needs nothing when that group isn't one of Layby's any more", () => {
    expect(steps([tab(1, "https://fir.example/", { joined: "Gone" })])).toEqual([]);
  });
});

describe("a link's tab whose group no rule has now", () => {
  const fir = "https://fir.example/";
  const joined = { joined: "g-gone", ...by({ ...inWork, title: "Old" }) };
  const beside = by({ ...inWork, title: "Old" });

  test("goes where the rules send the others in it", () => {
    const tabs = [tab(1, BIRCH, beside), tab(2, fir, joined), tab(3, CEDAR, { group: inTrees })];
    expect(steps(tabs)).toEqual([{ do: "group", tabIds: [1, 2], into: 72 }]);
  });

  test("leaves with the others when none of them has a group", () => {
    const tabs = [tab(1, CEDAR, beside), tab(2, fir, joined)];
    expect(steps(tabs, newShared())).toEqual([{ do: "ungroup", tabIds: [1, 2] }]);
  });

  test("stays when nothing says where it goes", () => {
    expect(steps([tab(1, fir, joined)])).toEqual([]);
    const parting = [tab(1, ACME, beside), tab(2, fir, joined), tab(3, BIRCH, beside)];
    expect(steps(parting)).toEqual([
      { do: "group", tabIds: [1], into: newGroup(work) },
      { do: "group", tabIds: [3], into: newGroup(trees) },
    ]);
  });
});

describe("a tab with no group to be in", () => {
  const fir = "https://fir.example/";

  test("is taken out of a group that Layby put it in", () => {
    const tabs = [
      tab(1, ACME, { group: inWork }),
      tab(2, fir, by(inWork)),
      tab(3, fir, by(inTrees)),
    ];
    expect(steps(tabs)).toEqual([{ do: "ungroup", tabIds: [2, 3] }]);
  });

  test("is taken out of one that no rule has now", () => {
    const tabs = [
      tab(1, fir, by(inWork)),
      tab(2, fir, { group: inWork }),
      tab(3, fir, { ...by(inWork), movedByHand: true }),
    ];
    expect(steps(tabs, newShared())).toEqual([{ do: "ungroup", tabIds: [1] }]);
  });

  test.each([
    ["the person's own group", inTrip],
    ["the person's own group with the name of a rule's", inWork],
    ["a group with no name", { ...inTrip, title: "" }],
    ["a group whose name differs in capitals", { ...inWork, title: "work" }],
    ["Layby's Dormant group", { ...inTrip, title: "Dormant 2", color: "grey" }],
  ])("is left in %s", (_, group) => {
    expect(steps([tab(1, fir, { group })])).toEqual([]);
  });
});

describe("a renamed group", () => {
  const office: RuleGroup = { ...work, name: "Office" };
  const renamed: Shared = { ...usual, groups: [office, trees] };

  test("is renamed in Chrome when all its tabs are going to the new name", () => {
    const tabs = [tab(1, ACME, by(inWork)), tab(2, ACME, by(inWork)), tab(3, ACME)];
    expect(steps(tabs, renamed)).toEqual([
      { do: "set-group", groupId: 71, title: "Office" },
      { do: "group", tabIds: [3], into: 71 },
    ]);
  });

  test("is renamed in each window", () => {
    const tabs = [
      tab(1, ACME, by(inWork)),
      tab(2, ACME, { ...by({ ...inWork, id: 81 }), windowId: 2 }),
    ];
    expect(steps(tabs, renamed)).toEqual([
      { do: "set-group", groupId: 71, title: "Office" },
      { do: "set-group", groupId: 81, title: "Office" },
    ]);
  });

  test.each([
    ["the person put", { movedByHand: true }],
    ["is dormant", { dormant: true }],
  ])("keeps its old name for a tab that %s there", (_, more) => {
    const tabs = [tab(1, ACME, by(inWork)), tab(2, ACME, { ...by(inWork), ...more })];
    expect(steps(tabs, renamed)).toEqual([{ do: "group", tabIds: [1], into: newGroup(office) }]);
  });

  test("isn't renamed when its tabs are going to different groups", () => {
    const tabs = [tab(1, ACME, by(inWork)), tab(2, BIRCH, by(inWork))];
    expect(steps(tabs, renamed)).toEqual([
      { do: "group", tabIds: [1], into: newGroup(office) },
      { do: "group", tabIds: [2], into: newGroup(trees) },
    ]);
  });

  test("isn't renamed when the window has a group of the new name", () => {
    const inOffice = { ...inWork, id: 75, title: "Office" };
    const tabs = [tab(1, ACME, by(inWork)), tab(2, ACME, by(inOffice))];
    expect(steps(tabs, renamed)).toEqual([{ do: "group", tabIds: [1], into: 75 }]);
  });

  test("when two would get the same new name, one does and the other's tabs join it", () => {
    const tabs = [
      tab(1, BIRCH, by({ ...inTrees, id: 76, title: "Oaks" })),
      tab(2, CEDAR, by({ ...inTrees, id: 77, title: "Firs" })),
    ];
    expect(steps(tabs)).toEqual([
      { do: "set-group", groupId: 76, title: "Trees" },
      { do: "group", tabIds: [2], into: 76 },
    ]);
  });

  test("isn't renamed for a group of another colour, which Chrome would show wrongly", () => {
    const toTrees = sharing(rule("acme", ["acme.example"], { group: trees.id }));
    expect(steps([tab(1, ACME, by(inWork))], toTrees)).toEqual([
      { do: "group", tabIds: [1], into: newGroup(trees) },
    ]);
  });
});

describe("rules that overlap", () => {
  const either = rule("either", ["acme.example", "birch.example"], { group: trees.id });

  test.each([
    ["the higher one wins", [acmeToWork, either], [work, trees]],
    ["the higher one wins the other way round", [either, acmeToWork], [trees, trees]],
  ])("%s, and a rule joined by “or” takes any of its sites", (_, rules, [acme, birch]) => {
    const shared = sharing(...rules);
    const [one, two] = [tab(1, ACME), tab(2, BIRCH)];
    expect(steps([one], shared)).toEqual([{ do: "group", tabIds: [1], into: newGroup(acme!) }]);
    expect(steps([two], shared)).toEqual([{ do: "group", tabIds: [2], into: newGroup(birch!) }]);
  });

  test("a higher rule that only sets a time limit leaves the group to the lower one", () => {
    const limit = rule("limit", ["acme.example"], { close: null });
    expect(steps([tab(1, ACME)], sharing(limit, acmeToWork))).toEqual([
      { do: "group", tabIds: [1], into: newGroup(work) },
    ]);
  });

  test("a lower rule that pins beats a higher one that groups, as pins sit outside groups", () => {
    const pinAcme = rule("pin", ["acme.example"], { pin: true });
    expect(steps([tab(1, ACME)], sharing(acmeToWork, pinAcme))).toEqual([
      { do: "pin", tabId: 1, pinned: true },
    ]);
  });
});

describe("nothing to do", () => {
  test("gives no steps when each tab is where it belongs", () => {
    const tabs = [
      tab(1, ELM, { pinned: true, pinnedBy: "rule" }),
      tab(2, ACME, { group: inWork }),
      tab(3, BIRCH, { group: inTrees }),
      tab(4, "https://fir.example/"),
      tab(5, "https://fir.example/", { group: inTrip }),
    ];
    expect(steps(tabs)).toEqual([]);
  });

  test("gives no steps without tabs, or without rules", () => {
    expect(steps([])).toEqual([]);
    expect(steps([tab(1, ACME), tab(2, ELM, { pinned: true })], newShared())).toEqual([]);
  });

  test("is left once the steps are taken", () => {
    const office: RuleGroup = { ...work, name: "Office" };
    const tabs = [
      tab(1, ACME, by(inWork)),
      tab(2, CEDAR, { pinned: true, pinnedBy: "rule" }),
      tab(3, ELM, by(inTrees)),
      tab(4, BIRCH, { group: inTrip }),
      tab(5, "https://fir.example/", by({ ...inTrees, id: 79 })),
      tab(6, ACME, { windowId: 2 }),
      tab(7, BIRCH, { windowId: 2, ...by({ ...inWork, id: 81, title: "Office" }) }),
    ];
    const shared = { ...usual, groups: [office, trees] };
    const wanted = steps(tabs, shared);
    const after = taken(tabs, wanted);
    expect(
      after.map(({ tabId, pinned, group }) => [tabId, pinned ? "pinned" : group?.title]),
    ).toEqual([
      [1, "Office"],
      [2, "Trees"],
      [3, "pinned"],
      [4, "Trip"],
      [5, undefined],
      [6, "Office"],
      [7, "Trees"],
    ]);
    expect(steps(after, shared)).toEqual([]);
  });
});
