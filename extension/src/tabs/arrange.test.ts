import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type MockInstance,
  test,
  vi,
} from "vite-plus/test";
import { ask } from "../chrome/messages";
import { openStore } from "../chrome/store";
import * as chromeTabs from "../chrome/tabs";
import { type LiveTab, liveTabs } from "../chrome/tabs";
import { type PretendChrome, type PretendTab, pretendChrome } from "../testing/pretend-chrome";
import { arrange, looksDormant, type Step } from "./arrange";
import type { Feature } from "./feature";
import type { OpenTab } from "./saved-tab";
import { startBackground } from "./start";

const NOON = Date.UTC(2026, 11, 29, 12);
const MAIL = "https://mail.example/";
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const DOGWOOD = "https://dogwood.example/";
const ELM = "https://elm.example/";
const TREES = { title: "Trees", color: "green" };

let pretend: PretendChrome;
let logged: MockInstance<typeof console.error>;

/** What the feature does at its next round, and what became of it. */
let steps: Step[] = [];
let answers: (boolean | string)[] = [];
/** Pages still marked as moving once Layby had finished, which must be none. */
let leftMoving: string[] = [];
let beforeSteps: () => Promise<unknown> = async () => {};
/** Every group the rounds were told the person had dragged. */
let toldDragged: number[] = [];

const arranger: Feature = {
  name: "arranger",
  async round({ keeper, draggedGroups }) {
    toldDragged.push(...draggedGroups);
    const wanted = steps.splice(0);
    if (wanted.length === 0) return false;
    await beforeSteps();
    try {
      const isChanged = await arrange(keeper, wanted);
      answers.push(isChanged);
      return isChanged;
    } catch (error) {
      answers.push((error as Error).message);
      return false;
    } finally {
      leftMoving.push(...(await moving()));
    }
  },
};

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  steps = [];
  answers = [];
  leftMoving = [];
  beforeSteps = async () => {};
  toldDragged = [];
});
afterEach(() => {
  pretend.remove();
  const unexpected = logged.mock.calls;
  logged.mockRestore();
  expect(unexpected).toEqual([]);
  expect(leftMoving).toEqual([]);
});

const start = () => pretend.start(() => startBackground([arranger]));

/** Mail pinned, then Acme, Birch and Cedar in a group, then Dogwood and Elm. */
async function begin(): Promise<void> {
  const tabs: PretendTab[] = [
    { url: MAIL, pinned: true },
    { url: ACME, group: TREES },
    { url: BIRCH, group: TREES },
    { url: CEDAR, group: TREES },
    { url: DOGWOOD },
    { url: ELM },
  ];
  pretend = pretendChrome({ now: NOON, windows: [tabs] });
  await start();
  // Tabs already in a group when Layby first sees them are marked, which these tests aren't about.
  const store = await openStore();
  await store.write({ put: (await store.open()).map((tab) => ({ ...tab, movedByHand: false })) });
  await pretend.settle();
}

async function live(url: string): Promise<LiveTab> {
  const found = (await liveTabs()).find((tab) => tab.url === url);
  if (!found) throw new Error(`No tab shows ${url}.`);
  return found;
}
const idOf = async (url: string) => (await live(url)).tabId;
const groupOf = async (url: string) => (await live(url)).group?.id ?? 0;

async function records(): Promise<OpenTab[]> {
  return (await openStore()).open();
}
const marked = async () => (await records()).filter((tab) => tab.movedByHand).map((tab) => tab.url);
const moving = async () => (await records()).filter((tab) => tab.moving).map((tab) => tab.url);

const strip = () =>
  pretend
    .tabs()
    .map(({ url, pinned, group }) => [new URL(url).host.split(".")[0], pinned ? "pinned" : group]);

const asStarted = [
  ["mail", "pinned"],
  ["acme", "Trees"],
  ["birch", "Trees"],
  ["cedar", "Trees"],
  ["dogwood", null],
  ["elm", null],
];

/** Has Layby take these steps, as a feature's round would. */
async function layby(...wanted: Step[]): Promise<void> {
  steps = wanted;
  await ask({ do: "look" });
  await pretend.settle();
}

/** Records and Chrome agree, so nothing is left for the next comparison to find. */
async function expectRecorded(): Promise<void> {
  const seen = (await liveTabs()).map(({ tabId, windowId, index, pinned, group }) => ({
    tabId,
    windowId,
    index,
    pinned,
    group,
  }));
  const saved = (await records()).map(({ tabId, windowId, index, pinned, group }) => ({
    tabId,
    windowId,
    index,
    pinned,
    group,
  }));
  const byId = (a: { tabId: number }, b: { tabId: number }) => a.tabId - b.tabId;
  expect(saved.sort(byId)).toEqual(seen.sort(byId));
}

type Change = {
  name: string;
  step: () => Promise<Step>;
  person: () => Promise<void>;
  after: (string | null)[][];
  byHand: string[];
  /** The call to Chrome that makes this change. */
  call: Parameters<PretendChrome["stopAt"]>[0];
};

const changes: Change[] = [
  {
    name: "moving a tab",
    step: async () => ({ do: "move-tab", tabId: await idOf(ELM), index: 4 }),
    person: async () => pretend.person.move(await idOf(ELM), 4),
    after: [...asStarted.slice(0, 4), ["elm", null], ["dogwood", null]],
    byHand: [ELM],
    call: "tabs.move",
  },
  {
    name: "moving a tab inside its group",
    step: async () => ({ do: "move-tab", tabId: await idOf(CEDAR), index: 1 }),
    person: async () => pretend.person.move(await idOf(CEDAR), 1),
    after: [
      ["mail", "pinned"],
      ["cedar", "Trees"],
      ["acme", "Trees"],
      ["birch", "Trees"],
      ...asStarted.slice(4),
    ],
    byHand: [CEDAR],
    call: "tabs.move",
  },
  {
    name: "grouping a tab",
    step: async () => ({ do: "group", tabIds: [await idOf(DOGWOOD)], into: await groupOf(ACME) }),
    person: async () => pretend.person.group([await idOf(DOGWOOD)], "Trees"),
    after: [...asStarted.slice(0, 4), ["dogwood", "Trees"], ["elm", null]],
    byHand: [DOGWOOD],
    call: "tabs.group",
  },
  {
    name: "making a new group",
    step: async () => {
      const { tabId, windowId } = await live(DOGWOOD);
      const into = { title: "Orders", color: "blue", collapsed: false, windowId };
      return { do: "group", tabIds: [tabId, await idOf(ELM)], into };
    },
    person: async () => pretend.person.group([await idOf(DOGWOOD), await idOf(ELM)], "Orders"),
    after: [...asStarted.slice(0, 4), ["dogwood", "Orders"], ["elm", "Orders"]],
    byHand: [DOGWOOD, ELM],
    call: "tabs.group",
  },

  {
    name: "unpinning a tab",
    step: async () => ({ do: "pin", tabId: await idOf(MAIL), pinned: false }),
    person: async () => pretend.person.pin(await idOf(MAIL), false),
    after: [["mail", null], ...asStarted.slice(1)],
    byHand: [MAIL],
    call: "tabs.update",
  },
  {
    name: "pinning a tab",
    step: async () => ({ do: "pin", tabId: await idOf(BIRCH), pinned: true }),
    person: async () => pretend.person.pin(await idOf(BIRCH), true),
    after: [
      ["mail", "pinned"],
      ["birch", "pinned"],
      ["acme", "Trees"],
      ["cedar", "Trees"],
      ...asStarted.slice(4),
    ],
    byHand: [],
    call: "tabs.update",
  },
  {
    name: "moving a group",
    step: async () => ({ do: "move-group", groupId: await groupOf(ACME), index: 3 }),
    person: () => pretend.person.moveGroup("Trees", 3),
    after: [asStarted[0]!, ...asStarted.slice(4), ...asStarted.slice(1, 4)],
    byHand: [],
    call: "tabGroups.move",
  },
];

describe.each(changes)("$name", ({ step, person, after, byHand, call }) => {
  test("by Layby marks nothing, and a second time there is nothing to do", async () => {
    await begin();
    const wanted = await step();
    await layby(wanted);
    expect(strip()).toEqual(after);
    expect(await marked()).toEqual([]);
    expect(await moving()).toEqual([]);
    await expectRecorded();

    await layby(wanted);
    expect(answers).toEqual([true, false]);
    expect(strip()).toEqual(after);
  });

  test("by the person marks the tab", async () => {
    await begin();
    await person();
    expect(strip()).toEqual(after);
    expect((await marked()).sort()).toEqual(byHand);
    await expectRecorded();
  });

  test("by the person as the background code starts marks the tab", async () => {
    await begin();
    pretend.stop();
    await pretend.settle();
    // The move itself is what makes Chrome start the code again.
    await pretend.start(() => {
      startBackground([arranger]);
      void person();
    });
    await pretend.settle();
    expect(strip()).toEqual(after);
    expect((await marked()).sort()).toEqual(byHand);
  });

  test.each([
    ["before saving that it will", "save", "before", false],
    ["after saving that it will", "save", "after", false],
    ["before the change", call, "before", false],
    ["after the change", call, "after", true],
  ] as const)("by Layby, stopping %s, marks nothing", async (_, at, when, isDone) => {
    await begin();
    const wanted = await step();
    beforeSteps = async () => pretend.stopAt(at, when);
    await layby(wanted);
    if (!isDone) expect(strip()).toEqual(asStarted);
    expect(answers).toEqual([]);

    await start();
    expect(await marked()).toEqual([]);
    expect(await moving()).toEqual([]);
    await expectRecorded();
  });
});

describe("what isn't a move by the person", () => {
  test("a neighbour that closes or opens marks nothing", async () => {
    await begin();
    await pretend.person.close(await idOf(ACME));
    await pretend.person.open("https://fir.example/");
    await pretend.person.link(await idOf(BIRCH), "https://gum.example/");
    expect(await marked()).toEqual([]);
    await expectRecorded();
  });

  test("a restart marks nothing", async () => {
    await begin();
    pretend.quit();
    await pretend.restart({ restore: true });
    await start();
    logged.mockClear();
    expect(strip()).toEqual(asStarted);
    expect(await marked()).toEqual([]);
    await expectRecorded();
  });
});

test("a tab put in a group while Chrome is being asked isn't told as a dragged group", async () => {
  await begin();
  const dogwood = await idOf(DOGWOOD);
  const realLiveTabs = chromeTabs.liveTabs;
  const spy = vi.spyOn(chromeTabs, "liveTabs").mockImplementationOnce(() => {
    // Not awaited, because settling would wait for this comparison.
    void pretend.person.group([dogwood], "Trees");
    return realLiveTabs();
  });
  await layby();
  spy.mockRestore();
  expect(strip()[4]).toEqual(["dogwood", "Trees"]);
  expect(await marked()).toEqual([DOGWOOD]);
  expect(toldDragged).toEqual([]);
});

test("ungrouping a whole group marks all its tabs", async () => {
  await begin();
  for (const url of [ACME, BIRCH, CEDAR]) await pretend.person.ungroup(await idOf(url));
  expect((await marked()).sort()).toEqual([ACME, BIRCH, CEDAR]);
});

describe("taking several steps", () => {
  test("nothing is saved and Chrome isn't asked when no step would change anything", async () => {
    await begin();
    const groupId = await groupOf(ACME);
    const { windowId } = await live(ACME);
    const before = await records();
    const none: Step[] = [
      { do: "pin", tabId: await idOf(MAIL), pinned: true },
      { do: "group", tabIds: [await idOf(ACME), await idOf(BIRCH)], into: groupId },
      { do: "group", tabIds: [await idOf(ACME)], into: { ...TREES, collapsed: true, windowId } },

      { do: "move-tab", tabId: await idOf(BIRCH), index: 2 },
      { do: "move-tab", tabId: await idOf(ELM), index: -1 },
      { do: "move-tab", tabId: await idOf(ELM), index: 40 },
      // Chrome keeps each tab on its own side of where the pinned tabs end.
      { do: "move-tab", tabId: await idOf(ACME), index: 0 },
      { do: "move-tab", tabId: await idOf(MAIL), index: 4 },
      { do: "move-tab", tabId: await idOf(MAIL), index: -1 },
      { do: "move-group", groupId, index: 1 },
      { do: "set-group", groupId, title: "Trees", collapsed: false },
      { do: "set-group", groupId },
      // None of these is there.
      { do: "pin", tabId: 1, pinned: true },
      { do: "group", tabIds: [await idOf(ELM)], into: 1 },
      { do: "group", tabIds: [1], into: groupId },

      { do: "move-tab", tabId: 1, index: 0 },
      { do: "move-group", groupId: 1, index: 0 },
      { do: "set-group", groupId: 1, title: "Gone" },
    ];
    beforeSteps = async () => {
      const refused = [
        "save",
        "tabs.update",
        "tabs.group",
        "tabs.move",
        "tabGroups.move",
        "tabGroups.update",
      ] as const;
      for (const call of refused) pretend.fail(call);
    };
    await layby(...none);
    expect(answers).toEqual([false]);
    expect(await records()).toEqual(before);
  });

  test("a later step is judged by what the ones before it did", async () => {
    await begin();
    const cedar = await idOf(CEDAR);
    // Cedar is already at 3, so the last step matters only because of the one before it.
    await layby(
      { do: "pin", tabId: await idOf(MAIL), pinned: false },

      { do: "move-tab", tabId: cedar, index: 2 },
      { do: "move-tab", tabId: cedar, index: 3 },
    );
    expect(strip()).toEqual([
      ["mail", null],
      ["acme", "Trees"],
      ["birch", "Trees"],
      ["cedar", "Trees"],
      ["dogwood", null],
      ["elm", null],
    ]);
    expect(answers).toEqual([true]);
    expect(await marked()).toEqual([]);
  });

  test("a group is renamed or closed up, and only what's given changes", async () => {
    await begin();
    const groupId = await groupOf(ACME);
    await layby({ do: "set-group", groupId, title: "Woods" });
    expect((await live(ACME)).group).toEqual({
      id: groupId,
      ...TREES,
      title: "Woods",
      collapsed: false,
    });
    await layby({ do: "set-group", groupId, collapsed: true });
    expect((await live(ACME)).group).toEqual({
      id: groupId,
      ...TREES,
      title: "Woods",
      collapsed: true,
    });
    expect(answers).toEqual([true, true]);
    expect((await records()).find((tab) => tab.url === ACME)?.group?.title).toBe("Woods");
    expect(await marked()).toEqual([]);
  });

  test("a new group has the look it was given", async () => {
    await begin();
    const { tabId, windowId } = await live(ELM);
    const look = { title: "Dormant 1", color: "grey", collapsed: true };
    await layby({ do: "group", tabIds: [tabId], into: { ...look, windowId } });
    expect((await live(ELM)).group).toMatchObject(look);
  });

  test("a tab that has gone is skipped, and the others are still moved", async () => {
    await begin();
    const [dogwood, elm, into] = [await idOf(DOGWOOD), await idOf(ELM), await groupOf(ACME)];
    await pretend.person.close(dogwood);
    await layby({ do: "group", tabIds: [dogwood, elm], into });
    expect(strip().at(-1)).toEqual(["elm", "Trees"]);
    expect(answers).toEqual([true]);
  });

  test("a tab that goes just as it's moved is skipped, and later steps are taken", async () => {
    await begin();
    const [mail, elm] = [await idOf(MAIL), await idOf(ELM)];
    pretend.fail("tabs.update", `No tab with id: ${mail}.`);
    await layby(
      { do: "pin", tabId: mail, pinned: false },
      { do: "move-tab", tabId: elm, index: 4 },
    );
    expect(answers).toEqual([true]);
    expect(strip().slice(-2)).toEqual([
      ["elm", null],
      ["dogwood", null],
    ]);
    expect(await moving()).toEqual([]);
  });
});

describe("when Chrome refuses", () => {
  test.each([
    ["because of a drag", "Tabs cannot be edited right now (user may be dragging a tab)."],
    ["for another reason", "Chrome is out of order."],
  ])("%s, the error is passed on, and a move after that is the person's", async (_, message) => {
    await begin();
    const [mail, elm] = [await idOf(MAIL), await idOf(ELM)];
    pretend.fail("tabs.move", message);
    await layby(
      { do: "pin", tabId: mail, pinned: false },
      { do: "move-tab", tabId: elm, index: 4 },
      { do: "set-group", groupId: await groupOf(ACME), title: "Woods" },
    );
    expect(answers).toEqual([message]);
    // The step before the refusal stays, and the ones after it weren't taken.
    expect(strip()).toEqual([["mail", null], ...asStarted.slice(1)]);
    expect(await moving()).toEqual([]);
    expect(await marked()).toEqual([]);

    await pretend.person.move(elm, 4);
    expect(await marked()).toEqual([ELM]);
  });

  test("to save that a tab will move, it isn't moved", async () => {
    await begin();
    const elm = await idOf(ELM);
    beforeSteps = async () => pretend.fail("save", "The disk is full.");
    await layby({ do: "move-tab", tabId: elm, index: 4 });
    expect(answers).toEqual(["The disk is full."]);
    expect(strip()).toEqual(asStarted);
  });
});

describe("what the person moved while the steps were worked out", () => {
  test("a tab stays where they put it, and is marked", async () => {
    await begin();
    const [dogwood, elm, into] = [await idOf(DOGWOOD), await idOf(ELM), await groupOf(ACME)];
    // Not awaited, because settling would wait for this round.
    beforeSteps = async () => void pretend.person.move(elm, 4);
    await layby({ do: "group", tabIds: [dogwood, elm], into });
    expect(strip()).toEqual([...asStarted.slice(0, 4), ["dogwood", "Trees"], ["elm", null]]);
    expect(await marked()).toEqual([ELM]);
  });

  test("a tab they pinned stays pinned, and isn't moved", async () => {
    await begin();
    const [dogwood, elm, into] = [await idOf(DOGWOOD), await idOf(ELM), await groupOf(ACME)];
    beforeSteps = async () => void pretend.person.pin(dogwood, true);
    await layby(
      { do: "move-tab", tabId: dogwood, index: 4 },
      { do: "group", tabIds: [dogwood, elm], into },
    );
    expect(strip()).toEqual([
      ["mail", "pinned"],
      ["dogwood", "pinned"],
      ...asStarted.slice(1, 4),
      ["elm", "Trees"],
    ]);
  });

  test("a tab they pin while an earlier step is taken stays pinned", async () => {
    await begin();
    const [dogwood, elm, into] = [await idOf(DOGWOOD), await idOf(ELM), await groupOf(ACME)];
    const take = chromeTabs.setGroup;
    vi.spyOn(chromeTabs, "setGroup").mockImplementationOnce((groupId, look) => {
      void pretend.person.pin(dogwood, true);
      return take(groupId, look);
    });
    await layby(
      { do: "set-group", groupId: into, title: "Woods" },
      { do: "group", tabIds: [dogwood, elm], into },
    );
    expect((await live(DOGWOOD)).pinned).toBe(true);
    expect((await live(ELM)).group?.id).toBe(into);
  });

  test("a tab they group while an earlier step is taken stays in their group", async () => {
    await begin();
    const [dogwood, elm, into] = [await idOf(DOGWOOD), await idOf(ELM), await groupOf(ACME)];
    const take = chromeTabs.setGroup;
    vi.spyOn(chromeTabs, "setGroup").mockImplementationOnce((groupId, look) => {
      void pretend.person.group([dogwood], "Mine");
      return take(groupId, look);
    });
    await layby(
      { do: "set-group", groupId: into, title: "Woods" },
      { do: "group", tabIds: [dogwood, elm], into },
      { do: "move-tab", tabId: dogwood, index: -1 },
    );
    expect(strip().slice(4)).toEqual([
      ["elm", "Woods"],
      ["dogwood", "Mine"],
    ]);
    expect(await marked()).toEqual([DOGWOOD]);
  });

  test("a tab isn't taken for theirs when an earlier step changed its group", async () => {
    await begin();
    const { tabId, windowId } = await live(DOGWOOD);
    const [mail, into] = [await idOf(MAIL), await groupOf(ACME)];
    await layby(
      { do: "pin", tabId: mail, pinned: false },
      { do: "group", tabIds: [mail], into },
      {
        do: "group",
        tabIds: [tabId],
        into: { ...TREES, title: "Oaks", collapsed: false, windowId },
      },
      {
        do: "group",
        tabIds: [mail, tabId],
        into: { ...TREES, title: "Elms", collapsed: false, windowId },
      },
    );
    expect([(await live(MAIL)).group?.title, (await live(DOGWOOD)).group?.title]).toEqual([
      "Elms",
      "Elms",
    ]);
    expect(await marked()).toEqual([]);
  });

  test("a group stays where they put it", async () => {
    await begin();
    const groupId = await groupOf(ACME);
    beforeSteps = async () => void pretend.person.moveGroup("Trees", 3);
    await layby({ do: "move-group", groupId, index: 2 });
    expect(answers).toEqual([false]);
    expect(strip().slice(-3)).toEqual(asStarted.slice(1, 4));
  });
});

test.each([
  ["Dormant", "grey", true],
  ["Dormant 2", "grey", true],
  ["Dormant 14", "grey", true],
  ["Dormant", "blue", false],
  ["Dormant tabs", "grey", false],
  ["dormant", "grey", false],
  ["Not Dormant", "grey", false],
  ["", "grey", false],
])("a group called '%s' in %s looks like Layby's own: %s", (title, color, expected) => {
  expect(looksDormant({ id: 1, title, color, collapsed: true })).toBe(expected);
});
