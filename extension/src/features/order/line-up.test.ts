import { newShared, readRules, type RuleGroup, type Shared } from "@layby/shared";
import { expect, test } from "vite-plus/test";
import type { Step } from "../../tabs/arrange";
import type { OpenTab } from "../../tabs/saved-tab";
import { lineUp } from "./line-up";

const named = (name: string): RuleGroup => ({ id: `g-${name}`, name, color: "blue" });

/** Its rules place start.example at the start, and end.example at the end. */
const ordering = (names: string[]): Shared => ({
  ...newShared(),
  groups: names.map(named),
  order: [...names.map((name) => named(name).id), "other", "dormant"],
  rules: (["start", "end"] as const).map((place) => ({
    id: place,
    when: "tab",
    any: false,
    conditions: [{ look: "site", value: `${place}.example` }],
    then: { place },
  })),
});
const usual = ordering(["Mail", "Work", "Trees"]);

const SITES: Record<string, string> = { "<": "start", ">": "end" };

function tab(text: string, index: number, group: string | null, windowId: number): OpenTab {
  const site = SITES[/[<>]/.exec(text)?.[0] ?? ""] ?? "acme";
  const groupId = group === null ? 0 : windowId * 1000 + group.charCodeAt(0) * 10 + group.length;
  const isParked = group?.startsWith("Dormant") && !text.endsWith("!");
  return {
    key: text,
    version: 1,
    url: `https://${site}.example/`,
    title: "A page",
    windowId,
    index,
    pinned: text.startsWith("^"),
    group:
      group === null
        ? null
        : {
            id: groupId,
            title: group.replace("_", " "),
            color: group.startsWith("Dormant") ? "grey" : "blue",
            collapsed: false,
          },
    active: false,
    openedAt: 1000,
    lastUsed: 2000,
    kept: false,
    pinnedBy: null,
    movedByHand: text.endsWith("!"),
    dormant: false,
    ...(isParked && { parkedIn: groupId }),
    fromApp: false,
    askedForCopy: false,
    audible: false,
    joined: null,
    backAt: null,
    state: "open",
    tabId: windowId * 1000 + text.replace(/\W/g, "").charCodeAt(0),
    leaving: null,
    moving: false,
    notBefore: null,
  };
}

/**
 * The tabs of a window, where `Work(a b)` is a group with two tabs. `^a` is pinned, `a!` was moved by hand, and a rule places `a<` at the start and `a>` at the end.
 */
function bar(text: string, windowId = 1): OpenTab[] {
  const wanted = text.split(/ (?![^(]*\))/).flatMap((block) => {
    const [, title = null, inside = block] = /^(\w+)\((.*)\)$/.exec(block) ?? [];
    return inside.split(" ").map((each) => [each, title] as const);
  });
  return wanted.map(([each, title], index) => tab(each, index, title, windowId));
}

function shown(tabs: OpenTab[]): string {
  const blocks: { id: number; title: string; keys: string[] }[] = [];
  for (const { key, tabId, group } of tabs) {
    const last = blocks.at(-1);
    if (group && last?.id === group.id) last.keys.push(key);
    else blocks.push({ id: group?.id ?? tabId, title: group?.title ?? "", keys: [key] });
  }
  return blocks
    .map(({ title, keys }) => (title ? `${title.replace(" ", "_")}(${keys.join(" ")})` : keys[0]))
    .join(" ");
}

/** What Chrome makes of the steps in one window. It refuses to split a group or the pinned tabs. */
function taken(tabs: OpenTab[], steps: Step[]): OpenTab[] {
  return steps.reduce((before, step) => {
    if (step.do !== "move-tab" && step.do !== "move-group") throw new Error(`Took "${step.do}".`);
    const isMoving = (each: OpenTab) =>
      step.do === "move-tab" ? each.tabId === step.tabId : each.group?.id === step.groupId;
    const moving = before.filter(isMoving);
    const others = before.filter((each) => !isMoving(each));
    const [left, right] = [others[step.index - 1], others[step.index]];
    const isInside = left?.group && left.group.id === right?.group?.id;
    if (moving.length === 0 || step.index > others.length) throw new Error("Nothing to move.");
    if (right?.pinned || (isInside && left.group?.id !== moving[0]?.group?.id)) {
      throw new Error("Chrome refuses to move it there.");
    }
    return others.toSpliced(step.index, 0, ...moving).map((each, index) => ({ ...each, index }));
  }, tabs);
}

/** Such as "Work to 2" for a group, or "a to 2" for a tab. */
const said = (tabs: OpenTab[], steps: Step[]) =>
  steps.map((step) => {
    if (step.do === "move-group") {
      const group = tabs.find((each) => each.group?.id === step.groupId)?.group;
      return `${group?.title} to ${step.index}`;
    }
    if (step.do !== "move-tab") throw new Error(`Said "${step.do}".`);
    const key = tabs.find((each) => each.tabId === step.tabId)?.key;
    return `${key?.replace(/\W/g, "")} to ${step.index}`;
  });

const steps = (tabs: OpenTab[], shared = usual) => lineUp(tabs, shared, readRules(shared));

type Case = { name: string; before: string; after: string; moves: string[] };

// The saved order is Mail, Work, Trees, tabs without a group, then Dormant.
const cases: Case[] = [
  {
    name: "groups go in the saved order, then the tabs without one, then Dormant",
    before: "Dormant(d) a Trees(t u) Work(w)",
    after: "Work(w) Trees(t u) a Dormant(d)",
    moves: ["Work to 0", "a to 4", "Dormant to 4"],
  },
  {
    name: "only the block that is out of place moves",
    before: "Work(w) Trees(t) a Mail(m n o)",
    after: "Mail(m n o) Work(w) Trees(t) a",
    moves: ["Mail to 0"],
  },
  {
    name: "a group that moves right lands after all the tabs of the one before it",
    before: "Work(w) Mail(m n)",
    after: "Mail(m n) Work(w)",
    moves: ["Work to 2"],
  },
  {
    name: "a group of the person's called Dormant follows whatever is on its left",
    before: "Work(w) Dormant(d!) a",
    after: "Work(w) Dormant(d!) a",
    moves: [],
  },
  {
    name: "a new tab at the far right goes before Dormant, also when it shows a count",
    before: "Work(w) a Dormant_2(d e) n",
    after: "Work(w) a n Dormant_2(d e)",
    moves: ["n to 2"],
  },
  {
    name: "tabs without a group keep the order they're in",
    before: "c a b Work(w)",
    after: "Work(w) c a b",
    moves: ["Work to 0"],
  },
  {
    name: "pinned tabs stay in front",
    before: "^p ^q Trees(t u) Work(w) s<",
    after: "^p ^q s< Work(w) Trees(t u)",
    moves: ["s to 2", "Work to 3"],
  },
  {
    name: "a tab without a group goes to the start or end of the window when a rule says so",
    before: "Work(w) a s< e> b Dormant(d f g)",
    after: "s< Work(w) a b Dormant(d f g) e>",
    moves: ["s to 0", "e to 7"],
  },
  {
    name: "a tab in a group goes to the start or end of its group",
    before: "Work(a e> b s< c)",
    after: "Work(s< a b c e>)",
    moves: ["s to 0", "e to 4"],
  },
  {
    name: "a tab goes to the start of its group where the group is by then",
    before: "^p Trees(t u v x) Work(a b s<)",
    after: "^p Work(s< a b) Trees(t u v x)",
    moves: ["Work to 1", "s to 1"],
  },
  {
    name: "a rule places a tab in a group Layby doesn't know too",
    before: "Trip(a b s<)",
    after: "Trip(s< a b)",
    moves: ["s to 0"],
  },
  {
    name: "a hand-moved tab between two groups stays between them when a third group moves",
    before: "Work(w) h! Trees(t) Mail(m)",
    after: "Mail(m) Work(w) h! Trees(t)",
    moves: ["Mail to 0"],
  },
  {
    name: "a group Layby doesn't know stays right after the block it follows",
    before: "Work(w) Trip(x) a Trees(t u)",
    after: "Work(w) Trip(x) Trees(t u) a",
    moves: ["a to 4"],
  },
  {
    name: "the group a hand-moved tab follows stays, and a larger one moves instead",
    before: "Trees(t) h! Work(w x)",
    after: "Work(w x) Trees(t) h!",
    moves: ["Work to 0"],
  },
  {
    name: "more blocks move when that leaves a hand-moved tab alone",
    before: "a h! Mail(m) Work(w) Trees(t)",
    after: "Mail(m) Work(w) Trees(t) a h!",
    moves: ["Mail to 0", "Work to 1", "Trees to 2"],
  },
  {
    name: "a hand-moved tab goes along when that alone keeps it beside its block",
    before: "a h! Work(w v) k!",
    after: "Work(w v) k! a h!",
    moves: ["a to 4", "h to 4"],
  },
  {
    name: "a hand-moved tab in front of the others stays beside its neighbour",
    before: "h! a Work(w x) s<",
    after: "s< Work(w x) h! a",
    moves: ["s to 0", "Work to 1"],
  },
  {
    name: "a hand-moved tab in front loses its neighbour rather than have another moved",
    before: "h! a b Work(w) k!",
    after: "h! Work(w) k! a b",
    moves: ["a to 4", "b to 4"],
  },
  {
    name: "a rule's start is in front of a hand-moved tab, also when that loses its neighbour",
    before: "h! a s< Work(w) k!",
    after: "s< h! Work(w) k! a",
    moves: ["s to 0", "a to 4"],
  },
  {
    name: "a rule's start is in front of the only other tab of a group, which was put there by hand",
    before: "Work(h! s<)",
    after: "Work(s< h!)",
    moves: ["s to 0"],
  },
  {
    name: "a window with only what the person placed is left alone",
    before: "h! Trip(x) k!",
    after: "h! Trip(x) k!",
    moves: [],
  },
  {
    name: "a rule doesn't place a tab that was moved by hand",
    before: "a s<! b e>! c Work(w x y z i j) k! l",
    after: "Work(w x y z i j) k! a s<! b e>! c l",
    moves: ["Work to 0", "k to 6"],
  },
  {
    name: "a hand-moved tab stays beside its neighbour inside a group",
    before: "Work(a e> h! b c)",
    after: "Work(a b c e> h!)",
    moves: ["b to 1", "c to 2"],
  },
  {
    name: "a group moves whole, also when its tabs were put there by hand",
    before: "Trees(t! u!) Work(w!)",
    after: "Work(w!) Trees(t! u!)",
    moves: ["Work to 0"],
  },
  {
    name: "nothing moves when everything is in order",
    before: "^p s< Mail(m) h! Work(w) Trip(x) Trees(t) a b Dormant(d) e>",
    after: "^p s< Mail(m) h! Work(w) Trip(x) Trees(t) a b Dormant(d) e>",
    moves: [],
  },
];

test.each(cases)("$name", ({ before, after, moves }) => {
  const tabs = bar(before);
  const wanted = steps(tabs);
  expect(said(tabs, wanted)).toEqual(moves);
  const lined = taken(tabs, wanted);
  expect(shown(lined)).toBe(after);
  expect(steps(lined)).toEqual([]);
});

test("ten groups in reverse take nine moves, and one more round takes none", () => {
  const names = [
    "Ash",
    "Birch",
    "Cedar",
    "Dogwood",
    "Elm",
    "Fir",
    "Gum",
    "Hazel",
    "Ivy",
    "Juniper",
  ];
  const shared = ordering(names);
  const inOrder = names.map((name, place) => `${name}(${"abcdefghij"[place]})`);
  const tabs = bar(inOrder.toReversed().join(" "));
  const wanted = steps(tabs, shared);
  expect(wanted).toHaveLength(9);
  const lined = taken(tabs, wanted);
  expect(shown(lined)).toBe(inOrder.join(" "));
  expect(steps(lined, shared)).toEqual([]);
});

test("each window is lined up on its own, whatever order its tabs are listed in", () => {
  const first = bar("^p Trees(t u) Work(w)", 1);
  const second = bar("Work(w) a Mail(m)", 2);
  const third = bar("Work(w) Trees(t)", 3);
  const wanted = steps([...second, ...third, ...first].toReversed());
  const [work, mail] = [first[3]?.group?.id, second[2]?.group?.id];
  expect(wanted).toHaveLength(2);
  expect(wanted).toEqual(
    expect.arrayContaining([
      { do: "move-group", groupId: work, index: 1 },
      { do: "move-group", groupId: mail, index: 0 },
    ]),
  );
});
