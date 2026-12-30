import { type Edit, newSettings, type Rule } from "@layby/shared";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type MockInstance,
  test,
  vi,
} from "vite-plus/test";
import { ask } from "../../chrome/messages";
import { saveSettings } from "../../chrome/settings";
import { openStore } from "../../chrome/store";
import * as chromeTabs from "../../chrome/tabs";
import background from "../../entrypoints/background";
import * as arranging from "../../tabs/arrange";
import type { OpenTab } from "../../tabs/saved-tab";
import { type PretendChrome, type PretendTab, pretendChrome } from "../../testing/pretend-chrome";

const NOON = Date.UTC(2026, 11, 29, 12);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const DELL = "https://dell.example/";
const ELM = "https://elm.example/";

const covering = (site: string, then: Rule["then"], group?: "Work"): Edit => ({
  type: "save-rule",
  rule: { id: site, when: "tab", any: false, conditions: [{ look: "site", value: site }], then },
  group: group && { id: "g-work", name: group, color: "blue" },
});

let pretend: PretendChrome;
let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  pretend.remove();
  const unexpected = [...logged.mock.calls];
  vi.restoreAllMocks();
  expect(unexpected).toEqual([]);
});

/** Every feature, because the closing round sets the timer and the order round places a woken tab. */
const start = () => pretend.start(() => background.main());

/** Opens these windows at noon. The first tab of each is in front, and Layby was installed long ago. */
async function begin(...windows: (string | PretendTab)[][]): Promise<void> {
  pretend = pretendChrome({
    now: NOON,
    windows: windows.map((tabs) =>
      tabs.map((tab) => (typeof tab === "string" ? { url: tab } : tab)),
    ),
  });
  pretend.pageAccess(true);
  await saveSettings(newSettings(NOON - 30 * DAY));
  await start();
}

/** Acme in front, and then these in the Dormant group. */
async function beginDormant(...urls: string[]): Promise<void> {
  await begin([ACME, ...urls]);
  await pretend.tick(12 * HOUR);
  expect(bars()).toEqual([[ACME, ...urls.map((url) => `Dormant ${urls.length}: ${url}`)]]);
}

/** Each window's tabs, from left to right, with their group. */
const bars = () =>
  [...Map.groupBy(pretend.tabs(), (tab) => tab.windowId).values()].map((tabs) =>
    tabs.map(({ url, group }) => (group === null ? url : `${group}: ${url}`)),
  );

function idOf(url: string): number {
  const found = pretend.tabs().find((tab) => tab.url === url);
  if (!found) throw new Error(`No tab shows ${url}.`);
  return found.tabId;
}

const dormantGroups = async () => {
  const live = await chromeTabs.liveTabs();
  const byId = new Map(live.flatMap(({ group }) => (group ? [[group.id, group] as const] : [])));
  return [...byId.values()].map(({ title, color, collapsed }) => ({ title, color, collapsed }));
};
const closedGroup = (title: string) => ({ title, color: "grey", collapsed: true });

const records = async () => (await openStore()).open();
async function recordOf(url: string): Promise<OpenTab> {
  const [found, ...more] = (await records()).filter((tab) => tab.url === url);
  if (!found || more.length > 0) throw new Error(`Expected one open record for ${url}.`);
  return found;
}
const marksOf = async (url: string) => {
  const { dormant, movedByHand } = await recordOf(url);
  return { dormant, movedByHand };
};
const awake = { dormant: false, movedByHand: false };
const asleep = { dormant: true, movedByHand: false };

async function edit(change: Edit): Promise<string> {
  const answer = await ask({ do: "edit", edit: change });
  await pretend.settle();
  if (!answer.ok || answer.undo === null) throw new Error("The edit changed nothing.");
  return answer.undo;
}

async function undo(id: string): Promise<void> {
  expect(await ask({ do: "undo", id })).toEqual({ ok: true, undo: null });
  await pretend.settle();
}

describe("a tab nothing else decides about", () => {
  test("goes into a closed grey group with a count after 12 hours", async () => {
    await begin([BIRCH, ACME, CEDAR]);
    await pretend.person.go(idOf(ACME));
    await pretend.tick(12 * HOUR - 1);
    expect(bars()).toEqual([[BIRCH, ACME, CEDAR]]);
    await pretend.tick(1);
    expect(bars()).toEqual([[ACME, `Dormant 2: ${BIRCH}`, `Dormant 2: ${CEDAR}`]]);
    expect(await dormantGroups()).toEqual([closedGroup("Dormant 2")]);
    expect([await marksOf(BIRCH), await marksOf(CEDAR)]).toEqual([asleep, asleep]);
    expect(pretend.tabs().find((tab) => tab.active)?.url).toBe(ACME);
  });

  test("goes into the group of its own window", async () => {
    await begin([ACME, BIRCH], [CEDAR, DELL, ELM]);
    await pretend.tick(12 * HOUR);
    expect(bars()).toEqual([
      [ACME, `Dormant 1: ${BIRCH}`],
      [CEDAR, `Dormant 2: ${DELL}`, `Dormant 2: ${ELM}`],
    ]);
  });

  test("joins the ones already there, and the group stays closed", async () => {
    await beginDormant(BIRCH);
    await pretend.person.open(CEDAR, { active: false });
    await pretend.tick(12 * HOUR);
    expect(bars()).toEqual([[ACME, `Dormant 2: ${CEDAR}`, `Dormant 2: ${BIRCH}`]]);
    expect(await dormantGroups()).toEqual([closedGroup("Dormant 2")]);
  });

  test("isn't one a rule matches, or that is pinned, kept, playing, in a group or placed by hand", async () => {
    const [work, pinned, playing, moved] = ["work", "pinned", "playing", "moved"].map(
      (name) => `https://${name}.example/`,
    ) as [string, string, string, string];
    await begin([
      { url: pinned, pinned: true },
      { url: ACME, active: true },
      BIRCH,
      CEDAR,
      { url: playing, audible: true },
      { url: work, group: { title: "Work" } },
      moved,
    ]);
    await edit(covering("birch.example", { close: 14 * DAY }));
    await ask({ do: "keep", key: (await recordOf(CEDAR)).key, kept: true });
    await pretend.person.move(idOf(moved), 2);
    const before = bars();
    await pretend.tick(2 * DAY);
    expect(bars()).toEqual(before);
    expect(await dormantGroups()).toEqual([{ title: "Work", color: "grey", collapsed: false }]);
  });

  test("closes at its limit from the group, which goes with its last tab", async () => {
    await beginDormant(BIRCH, CEDAR);
    await pretend.tick(3 * DAY - 12 * HOUR - 1);
    expect(bars()).toEqual([[ACME, `Dormant 2: ${BIRCH}`, `Dormant 2: ${CEDAR}`]]);
    await pretend.tick(1);
    expect(bars()).toEqual([[ACME]]);
    const closed = await (await openStore()).closed();
    expect(new Map(closed.map(({ url, why }) => [url, why]))).toEqual(
      new Map([BIRCH, CEDAR].map((url) => [url, { kind: "unused", ms: 3 * DAY }])),
    );
  });
});

describe("a dormant tab", () => {
  test("stays when the person opens the group to look inside", async () => {
    await beginDormant(BIRCH, CEDAR);
    await pretend.person.openGroup("Dormant 2", true);
    await pretend.tick(HOUR);
    expect(bars()).toEqual([[ACME, `Dormant 2: ${BIRCH}`, `Dormant 2: ${CEDAR}`]]);
    expect(await dormantGroups()).toEqual([{ ...closedGroup("Dormant 2"), collapsed: false }]);
    expect([await marksOf(BIRCH), await marksOf(CEDAR)]).toEqual([asleep, asleep]);
  });

  test("returns to its usual place when the person goes to it, and the group closes again", async () => {
    await beginDormant(BIRCH, CEDAR, DELL);
    await pretend.person.openGroup("Dormant 3", true);
    await pretend.person.go(idOf(CEDAR));
    expect(bars()).toEqual([[ACME, CEDAR, `Dormant 2: ${BIRCH}`, `Dormant 2: ${DELL}`]]);
    expect(await dormantGroups()).toEqual([closedGroup("Dormant 2")]);
    expect(await marksOf(CEDAR)).toEqual(awake);
    expect(pretend.tabs().find((tab) => tab.active)?.url).toBe(CEDAR);
  });

  test("starts its 12 hours again once the person leaves it", async () => {
    await beginDormant(BIRCH);
    await pretend.person.go(idOf(BIRCH));
    expect(bars()).toEqual([[ACME, BIRCH]]);
    await pretend.tick(HOUR);
    await pretend.person.go(idOf(ACME));
    await pretend.tick(12 * HOUR - 1);
    expect(bars()).toEqual([[ACME, BIRCH]]);
    await pretend.tick(1);
    expect(bars()).toEqual([[ACME, `Dormant 1: ${BIRCH}`]]);
  });

  test("leaves when it's kept or pinned, and the count follows", async () => {
    await beginDormant(BIRCH, CEDAR, DELL);
    await ask({ do: "keep", key: (await recordOf(BIRCH)).key, kept: true });
    await pretend.settle();
    expect(bars()).toEqual([[ACME, BIRCH, `Dormant 2: ${CEDAR}`, `Dormant 2: ${DELL}`]]);
    await pretend.person.pin(idOf(CEDAR), true);
    expect(bars()).toEqual([[CEDAR, ACME, BIRCH, `Dormant 1: ${DELL}`]]);
    expect([await marksOf(BIRCH), await marksOf(CEDAR)]).toEqual([awake, awake]);
  });

  test("goes back to the group when pinning it is undone, and still wakes", async () => {
    await beginDormant(BIRCH, CEDAR);
    const answer = await ask({ do: "pin", key: (await recordOf(BIRCH)).key, pinned: true });
    await pretend.settle();
    expect(bars()).toEqual([[BIRCH, ACME, `Dormant 1: ${CEDAR}`]]);
    if (!answer.ok || answer.undo === null) throw new Error("It wasn't pinned.");
    await undo(answer.undo);
    expect(bars()).toEqual([[ACME, `Dormant 2: ${BIRCH}`, `Dormant 2: ${CEDAR}`]]);
    await pretend.person.go(idOf(BIRCH));
    expect(bars()).toEqual([[ACME, BIRCH, `Dormant 1: ${CEDAR}`]]);
  });

  test("leaves the count when the person closes it", async () => {
    await beginDormant(BIRCH, CEDAR);
    await pretend.person.close(idOf(BIRCH));
    expect(bars()).toEqual([[ACME, `Dormant 1: ${CEDAR}`]]);
  });

  test("opens outside the group when it's reopened", async () => {
    await beginDormant(BIRCH, CEDAR);
    const { key, windowId } = await recordOf(BIRCH);
    await pretend.person.close(idOf(BIRCH));
    expect(await ask({ do: "reopen", key, windowId })).toMatchObject({ ok: true });
    await pretend.settle();
    expect(bars()).toEqual([[ACME, BIRCH, `Dormant 1: ${CEDAR}`]]);
    expect(await recordOf(BIRCH)).toMatchObject({ ...awake, joined: null });
  });

  test("goes to the group of a new rule that matches it", async () => {
    await beginDormant(BIRCH, CEDAR);
    await edit(covering("birch.example", { group: "g-work" }, "Work"));
    expect(bars()).toEqual([[`Work: ${BIRCH}`, ACME, `Dormant 1: ${CEDAR}`]]);
    expect(await marksOf(BIRCH)).toEqual(awake);
  });

  test("leaves for a rule that sets only its limit, and returns when that is undone", async () => {
    await beginDormant(BIRCH, CEDAR);
    const id = await edit(covering("birch.example", { close: 14 * DAY }));
    expect(bars()).toEqual([[ACME, BIRCH, `Dormant 1: ${CEDAR}`]]);
    await undo(id);
    expect(bars()).toEqual([[ACME, `Dormant 2: ${BIRCH}`, `Dormant 2: ${CEDAR}`]]);
  });

  test("leaves with all the others once tabs never go dormant", async () => {
    await beginDormant(BIRCH, CEDAR);
    await edit({ type: "limits", dormantAfter: null, closeAfter: 3 * DAY });
    expect(bars().map((tabs) => tabs.toSorted())).toEqual([[ACME, BIRCH, CEDAR]]);
    expect([await marksOf(BIRCH), await marksOf(CEDAR)]).toEqual([awake, awake]);
  });

  test.each([false, true])(
    "still wakes after restoring the last window (background stopped: %s)",
    async (stop) => {
      await begin([ACME, { url: ELM, group: { title: "Dormant 2", color: "grey" } }, BIRCH, CEDAR]);
      await pretend.tick(12 * HOUR);
      const before = await recordOf(BIRCH);
      const window = pretend.tabs()[0]!.windowId;
      await pretend.person.closeWindow(window);
      expect(pretend.tabs()).toEqual([]);
      if (stop) {
        pretend.stop();
        await start();
      }
      await pretend.person.reopenLast();
      const restored = await recordOf(BIRCH);
      expect(restored.windowId).not.toBe(window);
      expect(restored.group?.id).not.toBe(before.group?.id);
      expect(restored.parkedIn).toBe(restored.group?.id);
      await pretend.person.go(idOf(BIRCH));
      await pretend.person.go(idOf(ELM));
      expect(bars()).toEqual([[ACME, `Dormant 2: ${ELM}`, BIRCH, `Dormant 1: ${CEDAR}`]]);
    },
  );

  test("is still in the group after Chrome restarts, and still wakes", async () => {
    await beginDormant(BIRCH, CEDAR);
    pretend.quit();
    await pretend.restart({ restore: true });
    await start();
    expect(bars()).toEqual([[ACME, `Dormant 2: ${BIRCH}`, `Dormant 2: ${CEDAR}`]]);
    expect(await dormantGroups()).toEqual([closedGroup("Dormant 2")]);
    await pretend.person.go(idOf(BIRCH));
    expect(bars()).toEqual([[ACME, BIRCH, `Dormant 1: ${CEDAR}`]]);
  });
});

/** Acme first, because which end of a group a tab joins is up to Chrome. */
const byName = (a: string, b: string) => (a === ACME ? -1 : b === ACME ? 1 : a.localeCompare(b));

describe("the person's own moves", () => {
  test("a tab they drag in is counted, and stays when they go to it", async () => {
    await beginDormant(BIRCH);
    await pretend.person.open(CEDAR, { active: false });
    await pretend.person.group([idOf(CEDAR)], "Dormant 1");
    expect(await marksOf(CEDAR)).toEqual(asleep);
    expect(await dormantGroups()).toMatchObject([{ title: "Dormant 2" }]);
    await pretend.person.go(idOf(CEDAR));
    await pretend.tick(HOUR);
    expect(pretend.tabs().find((tab) => tab.url === CEDAR)?.group).toBe("Dormant 2");
  });

  test("a tab they drag out leaves the count, and never goes dormant again", async () => {
    await beginDormant(BIRCH, CEDAR);
    await pretend.person.ungroup(idOf(BIRCH));
    expect(await marksOf(BIRCH)).toEqual({ dormant: false, movedByHand: true });
    expect(await dormantGroups()).toEqual([closedGroup("Dormant 1")]);
    await pretend.tick(DAY);
    expect(pretend.tabs().find((tab) => tab.url === BIRCH)?.group).toBeNull();
  });

  test("a tab they drag out and in again stays when they go to it", async () => {
    await beginDormant(BIRCH, CEDAR);
    await pretend.person.ungroup(idOf(BIRCH));
    await pretend.person.group([idOf(BIRCH)], "Dormant 1");
    await pretend.person.go(idOf(BIRCH));
    expect(pretend.tabs().find((tab) => tab.url === BIRCH)?.group).toBe("Dormant 2");
  });

  test("a group they rename is theirs, with its tabs", async () => {
    await beginDormant(BIRCH, CEDAR);
    await pretend.person.renameGroup("Dormant 2", "");
    await pretend.person.renameGroup("", "Later");
    await pretend.person.go(idOf(BIRCH));
    await pretend.tick(HOUR);
    expect(bars()).toEqual([[ACME, `Later: ${BIRCH}`, `Later: ${CEDAR}`]]);
  });
});

describe("the person's own grey group with the same name", () => {
  const own = (title: string) => ({ url: ELM, group: { title, color: "grey" } });

  test.each(["Dormant", "Dormant 1"])(
    "called %s keeps its name and gets no tabs",
    async (title) => {
      await begin([ACME, own(title), BIRCH]);
      const [before] = await dormantGroups();
      const id = (await recordOf(ELM)).group?.id;
      await pretend.tick(12 * HOUR);
      expect(bars()).toEqual([[ACME, `${title}: ${ELM}`, `Dormant 1: ${BIRCH}`]]);
      expect((await recordOf(ELM)).group?.id).toBe(id);
      expect((await recordOf(BIRCH)).group?.id).not.toBe(id);
      expect((await dormantGroups())[0]).toEqual(before);
      expect(await marksOf(ELM)).toEqual({ dormant: false, movedByHand: true });
    },
  );

  test("keeps a dormant tab they drag into it when they go to that tab", async () => {
    await begin([ACME, own("Dormant"), BIRCH, CEDAR]);
    await pretend.tick(12 * HOUR);
    await pretend.person.group([idOf(BIRCH)], "Dormant");
    expect(await marksOf(BIRCH)).toEqual({ dormant: false, movedByHand: true });
    await pretend.person.go(idOf(BIRCH));
    await pretend.tick(HOUR);
    const groupOf = (url: string) => pretend.tabs().find((tab) => tab.url === url)?.group;
    expect([BIRCH, ELM, CEDAR].map(groupOf)).toEqual(["Dormant", "Dormant", "Dormant 1"]);
  });

  test("is still told from Layby's after Chrome restarts", async () => {
    await begin([ACME, own("Dormant"), BIRCH, CEDAR]);
    await pretend.tick(12 * HOUR);
    pretend.quit();
    await pretend.restart({ restore: true });
    await start();
    await pretend.person.go(idOf(BIRCH));
    await pretend.person.go(idOf(ELM));
    expect(bars()).toEqual([[ACME, `Dormant: ${ELM}`, BIRCH, `Dormant 1: ${CEDAR}`]]);
  });

  test("is what Layby's becomes when only a tab they dragged in is left", async () => {
    await beginDormant(BIRCH);
    await pretend.person.open(CEDAR, { active: false });
    await pretend.person.group([idOf(CEDAR)], "Dormant 1");
    await pretend.person.go(idOf(BIRCH));
    const id = (await recordOf(CEDAR)).group?.id;
    await pretend.person.open(DELL, { active: false });
    await pretend.tick(12 * HOUR);
    expect((await recordOf(CEDAR)).group?.id).toBe(id);
    const dell = (await recordOf(DELL)).group;
    expect(dell).toMatchObject({ title: "Dormant 2" });
    expect(dell?.id).not.toBe(id);
  });
});

describe("when something goes wrong", () => {
  test.each([
    ["save", "after"],
    ["tabs.group", "before"],
    ["tabs.group", "after"],
    ["tabGroups.update", "before"],
    ["tabGroups.update", "after"],
  ] as const)("a stop at %s (%s) still leaves one Dormant group", async (call, when) => {
    await begin([ACME, BIRCH, CEDAR]);
    await pretend.tick(12 * HOUR - 1);
    pretend.stopAt(call, when);
    await pretend.tick(1);
    await start();
    expect(bars().map((tabs) => tabs.toSorted(byName))).toEqual([
      [ACME, `Dormant 2: ${BIRCH}`, `Dormant 2: ${CEDAR}`],
    ]);
    expect(await dormantGroups()).toEqual([closedGroup("Dormant 2")]);
    expect([await marksOf(BIRCH), await marksOf(CEDAR)]).toEqual([asleep, asleep]);
    await pretend.person.go(idOf(BIRCH));
    expect(bars()).toEqual([[ACME, BIRCH, `Dormant 1: ${CEDAR}`]]);
  });

  test.each([
    ["save", "after"],
    ["tabs.ungroup", "before"],
    ["tabs.ungroup", "after"],
    ["tabs.move", "after"],
  ] as const)("a stop at %s (%s) still takes a tab out", async (call, when) => {
    await beginDormant(BIRCH, CEDAR);
    pretend.stopAt(call, when);
    await pretend.person.go(idOf(BIRCH));
    await start();
    expect(bars()).toEqual([[ACME, BIRCH, `Dormant 1: ${CEDAR}`]]);
    expect(await marksOf(BIRCH)).toEqual(awake);
  });

  test("a change during a drag waits until it's over", async () => {
    await begin([ACME, BIRCH]);
    pretend.drag(true);
    await pretend.tick(12 * HOUR + 3 * SECOND);
    expect(bars()).toEqual([[ACME, BIRCH]]);
    pretend.drag(false);
    await pretend.tick(SECOND);
    expect(bars()).toEqual([[ACME, `Dormant 1: ${BIRCH}`]]);

    const wake = pretend.person.go(idOf(BIRCH));
    pretend.drag(true);
    await wake;
    expect(bars()).toEqual([[ACME, `Dormant 1: ${BIRCH}`]]);
    pretend.drag(false);
    await pretend.tick(SECOND);
    expect(bars()).toEqual([[ACME, BIRCH]]);
  });

  test("a failed save moves nothing, and is tried again a minute later", async () => {
    await begin([ACME, BIRCH]);
    await pretend.tick(12 * HOUR - 1);
    pretend.fail("save", "The disk is full.");
    await pretend.tick(1);
    expect(bars()).toEqual([[ACME, BIRCH]]);
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockClear();
    await pretend.tick(MINUTE);
    expect(bars()).toEqual([[ACME, `Dormant 1: ${BIRCH}`]]);
  });

  test("a tab that has gone takes nothing with it", async () => {
    await begin([ACME, BIRCH, CEDAR]);
    const real = arranging.arrange;
    vi.spyOn(arranging, "arrange").mockImplementation(async (keeper, steps) => {
      if (steps.length > 0 && pretend.tabs().length === 3) void pretend.person.close(idOf(BIRCH));
      return real(keeper, steps);
    });
    await pretend.tick(12 * HOUR);
    expect(bars()).toEqual([[ACME, `Dormant 1: ${CEDAR}`]]);
  });
});

test("a round that finds the group as it should be changes and saves nothing", async () => {
  await beginDormant(BIRCH, CEDAR);
  const before = await records();
  const calls = (["groupTabs", "setGroup", "placeTab", "moveTab", "moveGroup"] as const).map(
    (name) => vi.spyOn(chromeTabs, name),
  );
  await ask({ do: "look" });
  await pretend.settle();
  for (const call of calls) expect(call).not.toHaveBeenCalled();
  expect(await records()).toEqual(before);
});
