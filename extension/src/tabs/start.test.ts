import { newShared, type Edit } from "@layby/shared";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type MockInstance,
  test,
  vi,
} from "vite-plus/test";
import * as links from "../chrome/links";
import { features } from "../features";
import { ask } from "../chrome/messages";
import { loadSettings, saveSettings } from "../chrome/settings";
import { openStore } from "../chrome/store";
import { setPinned } from "../chrome/tabs";
import { setTimer } from "../chrome/timers";
import { loadWatch, saveWatch } from "../chrome/watch";
import { watchForNewFiles } from "../profiles/new-files";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { arrange } from "./arrange";
import { closeTabs } from "./close";
import type { Feature, Round } from "./feature";
import { createKeeper } from "./keeper";
import { startBackground } from "./start";

const NOON = Date.UTC(2026, 11, 29, 12);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";

const linksJoin = (on: boolean): Edit => ({ type: "links-join", on });
const limits: Edit = { type: "limits", dormantAfter: 2 * HOUR, closeAfter: 24 * HOUR };

let pretend: PretendChrome;
let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  pretend.remove();
  const unexpected = logged.mock.calls;
  logged.mockRestore();
  expect(unexpected).toEqual([]);
});

function expectLogged(times: number): void {
  expect(logged).toHaveBeenCalledTimes(times);
  logged.mockClear();
}

const start = (...features: Feature[]) => pretend.start(() => startBackground(features));

async function begin(...features: Feature[]): Promise<void> {
  pretend = pretendChrome({
    now: NOON,
    windows: [[{ url: ACME }, { url: BIRCH, group: { title: "Trees" } }]],
  });
  await start(...features);
}

/** Keeps every round it's given. `act` is what it does in each. */
function watcher(name = "watcher", act: (round: Round) => Promise<boolean> = async () => false) {
  const rounds: Round[] = [];
  const feature: Feature = {
    name,
    round(round) {
      rounds.push(round);
      return act(round);
    },
  };
  return { feature, rounds };
}

const urls = (round: Round | undefined) => round?.saved.map((tab) => tab.url).sort();
const idOf = (url: string) => pretend.tabs().find((tab) => tab.url === url)?.tabId ?? 0;

describe("a feature's round", () => {
  test("runs after each comparison, with the records and settings as they are now", async () => {
    const { feature, rounds } = watcher();
    await begin(feature);
    expect(rounds).toHaveLength(1);
    expect(urls(rounds[0])).toEqual([ACME, BIRCH]);
    expect(rounds[0]).toMatchObject({
      settings: { version: 1, installedAt: NOON, shared: newShared() },
      now: NOON,
      draggedGroups: [],
    });

    await pretend.tick(MINUTE);
    await pretend.person.navigate(idOf(ACME), CEDAR);
    expect(urls(rounds.at(-1))).toEqual([BIRCH, CEDAR]);
    expect(rounds.at(-1)?.live.map((tab) => tab.url)).toEqual([CEDAR, BIRCH]);
    expect(rounds.at(-1)?.now).toBe(NOON + MINUTE);
  });

  test("runs after a tab timer", async () => {
    const { feature, rounds } = watcher();
    await begin(feature);
    await setTimer("check", NOON + HOUR);
    await pretend.tick(HOUR);
    expect(rounds.map(({ now }) => now)).toEqual([NOON, NOON + HOUR]);
  });

  test.each([true, false])(
    "checking for new files runs no tab round (browser startup: %s)",
    async (starting) => {
      const { feature, rounds } = watcher();
      const onDisk = vi.fn(async () => "2.0.0");
      pretend = pretendChrome({ now: NOON, windows: [[{ url: ACME }]] });
      await pretend.start(() => {
        startBackground([feature], (run) => {
          if (starting) run();
        });
        watchForNewFiles(onDisk);
      });

      await pretend.tick(MINUTE);
      expect(onDisk).toHaveBeenCalledOnce();
      expect(rounds.map(({ now }) => now)).toEqual(starting ? [NOON] : []);

      await setTimer("check", NOON + 2 * MINUTE);
      await pretend.tick(MINUTE);
      expect(rounds.at(-1)?.now).toBe(NOON + 2 * MINUTE);
    },
  );

  test("runs after an edit, by the new rules", async () => {
    const { feature, rounds } = watcher();
    await begin(feature);
    const rule = {
      id: "mail",
      when: "tab" as const,
      any: false,
      conditions: [{ look: "site" as const, value: "acme.example" }],
      then: { pin: true as const },
    };
    expect(await ask({ do: "edit", edit: { type: "save-rule", rule } })).toMatchObject({
      ok: true,
    });
    await pretend.settle();
    expect(rounds).toHaveLength(2);
    expect(rounds[0]?.rules.matches("mail", { url: ACME, title: "" })).toBe(false);
    expect(rounds[1]?.rules.matches("mail", { url: ACME, title: "" })).toBe(true);
    expect(rounds[1]?.watch.editedAt).toBe(NOON);
  });

  test("reads link rules only while this profile has link handling on", async () => {
    const { feature, rounds } = watcher();
    await begin(feature);
    const rule = {
      id: "mail",
      when: "link" as const,
      any: false,
      conditions: [{ look: "site" as const, value: "acme.example" }],
      then: { profile: "p1" },
    };
    const settings = { ...rounds[0]!.settings, shared: { ...newShared(), rules: [rule] } };
    const clicked = { url: ACME, title: "", fromApp: true };

    await saveSettings(settings);
    await pretend.person.navigate(idOf(BIRCH), CEDAR);
    expect(rounds.at(-1)?.rules.settle(clicked).profile).toBeNull();

    await saveSettings({ ...settings, linksOn: true });
    await pretend.person.navigate(idOf(CEDAR), BIRCH);
    expect(rounds.at(-1)?.rules.settle(clicked).profile).toBe("p1");
  });

  test("sees what the one before it changed, once Chrome has been compared again", async () => {
    let isDone = false;
    const first = watcher("first", async ({ saved, keeper }) => {
      if (isDone) return false;
      isDone = true;
      const { tabId } = saved.find((tab) => tab.url === ACME)!;
      return arrange(keeper, [{ do: "pin", tabId, pinned: true }]);
    });
    const second = watcher("second");
    await begin(first.feature, second.feature);
    expect(second.rounds[0]?.saved.find((tab) => tab.url === ACME)?.pinned).toBe(true);
    // Its own events cause one more run, which finds nothing to do.
    expect(first.rounds).toHaveLength(2);
    expect(second.rounds).toHaveLength(2);
  });

  test("events during a run cause one more run, not one each", async () => {
    let isDone = false;
    const { feature, rounds } = watcher("busy", async () => {
      if (isDone) return false;
      isDone = true;
      for (const url of ["https://x.example/", "https://y.example/", "https://z.example/"]) {
        void pretend.person.open(url);
      }
      return false;
    });
    await begin(feature);
    // Loading three pages is over by the time the second run asks Chrome.
    expect(rounds.length).toBeLessThanOrEqual(3);
    expect(urls(rounds.at(-1))).toHaveLength(5);
  });

  test("doesn't run while Chrome reports no tabs", async () => {
    const { feature, rounds } = watcher();
    pretend = pretendChrome({ now: NOON, windows: [] });
    await start(feature);
    expect(rounds).toEqual([]);
    await pretend.person.openWindow([ACME]);
    expect(urls(rounds.at(-1))).toEqual([ACME]);
  });

  test("changes and saves nothing by itself", async () => {
    const { feature, rounds } = watcher();
    await begin(feature);
    const before = await everything();
    // Nothing may be saved, so a save would fail and be logged.
    pretend.fail("save");
    pretend.fail("storage.set");
    await ask({ do: "look" });
    await pretend.settle();
    expect(rounds).toHaveLength(2);
    expect(await everything()).toEqual(before);
  });
});

/** Everything a page can read. */
async function everything() {
  const store = await openStore();
  return {
    open: await store.open(),
    settings: await loadSettings(0),
    watch: await loadWatch(0),
  };
}

test("every feature starts listening at once, though one can't", async () => {
  const heard: string[] = [];
  const listener = (name: string, isBroken = false): Feature => ({
    name,
    listen() {
      heard.push(name);
      if (isBroken) throw new Error("This one is broken.");
    },
  });
  pretend = pretendChrome({ now: NOON, windows: [[{ url: ACME }]] });
  const during = await new Promise<string[]>((resolve) => {
    void pretend.start(() => {
      startBackground([listener("first", true), listener("second")]);
      resolve([...heard]);
    });
  });
  await pretend.settle();
  expect(during).toEqual(["first", "second"]);
  expectLogged(1);
  expect((await (await openStore()).open()).map((tab) => tab.url)).toEqual([ACME]);
});

describe("a round that fails", () => {
  test("doesn't stop the others, and everything runs again a minute later", async () => {
    let isBroken = true;
    const broken = watcher("broken", async () => {
      if (isBroken) throw new Error("This one is broken.");
      return false;
    });
    const other = watcher("other");
    await begin(broken.feature, other.feature);
    expectLogged(1);
    expect(other.rounds).toHaveLength(1);

    isBroken = false;
    await pretend.tick(MINUTE - 1);
    expect(broken.rounds).toHaveLength(1);
    await pretend.tick(1);
    expect(broken.rounds).toHaveLength(2);
    expect(other.rounds).toHaveLength(2);
    // It worked this time, so it isn't tried a third time.
    await pretend.tick(HOUR);
    expect(broken.rounds).toHaveLength(2);
  });

  test("may have changed something first, so the next one gets fresh records", async () => {
    let isBroken = true;
    const broken = watcher("broken", async () => {
      if (!isBroken) return false;
      isBroken = false;
      await setPinned(idOf(ACME), true);
      throw new Error("This one is broken.");
    });
    const other = watcher("other");
    await begin(broken.feature, other.feature);
    expectLogged(1);
    expect(other.rounds[0]?.saved.find((tab) => tab.url === ACME)?.pinned).toBe(true);
  });

  test("because of a drag runs again once the drag is over, and isn't logged", async () => {
    const mover = watcher("mover", ({ keeper }) =>
      arrange(keeper, [{ do: "pin", tabId: idOf(ACME), pinned: true }]),
    );
    const other = watcher("other");
    pretend = pretendChrome({ now: NOON, windows: [[{ url: BIRCH }, { url: ACME }]] });
    pretend.drag(true);
    await start(mover.feature, other.feature);
    expect(other.rounds).toHaveLength(1);
    await pretend.tick(3 * SECOND);
    expect(pretend.tabs().map((tab) => tab.pinned)).toEqual([false, false]);

    pretend.drag(false);
    await pretend.tick(SECOND);
    expect(pretend.tabs().map((tab) => [tab.url, tab.pinned])).toEqual([
      [ACME, true],
      [BIRCH, false],
    ]);
    const open = await (await openStore()).open();
    expect(open.map((tab) => tab.movedByHand)).toEqual([false, false]);
  });

  test("because of a drag runs again though the background code stopped meanwhile", async () => {
    const mover = () =>
      watcher("mover", ({ keeper }) =>
        arrange(keeper, [{ do: "pin", tabId: idOf(ACME), pinned: true }]),
      ).feature;
    pretend = pretendChrome({ now: NOON, windows: [[{ url: BIRCH }, { url: ACME }]] });
    pretend.drag(true);
    await start(mover());
    pretend.stop();
    pretend.drag(false);
    await pretend.tick(30 * SECOND);
    await start(mover());
    expect(pretend.tabs().map((tab) => tab.pinned)).toEqual([true, false]);
  });

  test("when the comparison fails, it is tried again a minute later", async () => {
    const { feature, rounds } = watcher();
    await begin(feature);
    pretend.fail("tabs.query");
    await pretend.person.sound(idOf(ACME), true);
    expectLogged(1);
    expect(rounds).toHaveLength(1);
    await pretend.tick(MINUTE);
    expect(rounds).toHaveLength(2);
    expect(rounds[1]?.saved.find((tab) => tab.url === ACME)?.audible).toBe(true);
  });
});

describe("a group the person drags", () => {
  const groupId = async () =>
    (await (await openStore()).open()).find((tab) => tab.url === BIRCH)?.group?.id;
  /** Moves the group, which has one tab, to the other end. */
  const drag = (index: number) => pretend.person.moveGroup("Trees", index);
  const dragged = (rounds: Round[]) => rounds.map((round) => round.draggedGroups);

  test("is told to one round, and then forgotten", async () => {
    const { feature, rounds } = watcher();
    await begin(feature);
    const id = await groupId();
    await drag(0);
    await pretend.person.open(CEDAR);
    expect(dragged(rounds).filter((ids) => ids.length > 0)).toEqual([[id]]);
    expect(rounds.at(-1)?.draggedGroups).toEqual([]);
  });

  test("is told to the next round when a page's question saw it first", async () => {
    const { feature, rounds } = watcher();
    await begin(feature);
    const id = await groupId();
    // The question gets its turn before the comparison the drag asks for.
    const asked = ask({ do: "look" });
    const moved = drag(0);
    expect(await asked).toEqual({ ok: true, undo: null });
    await moved;
    expect(dragged(rounds).flat()).toEqual([id]);
  });

  test.each([
    ["failed", "This one is broken.", MINUTE, 1],
    ["was refused", "Tabs cannot be edited right now (user may be dragging a tab).", SECOND, 0],
  ])("is told again after a round that %s", async (_, message, wait, logs) => {
    let isBroken = true;
    const { feature, rounds } = watcher("order", async ({ draggedGroups }) => {
      if (draggedGroups.length === 0 || !isBroken) return false;
      isBroken = false;
      throw new Error(message);
    });
    await begin(feature);
    const id = await groupId();
    await drag(0);
    expectLogged(logs);
    await pretend.tick(wait);
    expect(dragged(rounds).filter((ids) => ids.length > 0)).toEqual([[id], [id]]);
    expect(rounds.at(-1)?.draggedGroups).toEqual([]);
  });

  test("while a feature runs is told to those after it, and to all of them next time", async () => {
    let isDue = false;
    const first = watcher("first", async () => {
      if (!isDue) return false;
      isDue = false;
      await drag(0);
      return true;
    });
    const second = watcher("second");
    await begin(first.feature, second.feature);
    const id = await groupId();
    isDue = true;
    await ask({ do: "look" });
    await pretend.settle();
    expect(dragged(first.rounds)).toEqual([[], [], [id]]);
    expect(dragged(second.rounds)).toEqual([[], [id], [id]]);
  });
});

test("what Chrome said moved is kept until a comparison that knew it is saved", async () => {
  pretend = pretendChrome({ now: NOON, windows: [[{ url: ACME }, { url: BIRCH }]] });
  const moved = new Set<number>();
  const keeper = await createKeeper(new Set(), moved);
  await keeper.sync();
  await pretend.person.move(idOf(BIRCH), 0);
  moved.add(idOf(BIRCH));

  pretend.fail("save", "The disk is full.");
  await expect(keeper.sync()).rejects.toThrow("The disk is full.");
  expect([...moved]).toEqual([idOf(BIRCH)]);

  const comparison = keeper.sync();
  // Chrome may have answered before this one moved.
  moved.add(idOf(ACME));
  const { saved } = await comparison;
  expect(saved.find((tab) => tab.url === BIRCH)?.movedByHand).toBe(true);
  expect([...moved]).toEqual([idOf(ACME)]);
});

describe("a tab the person pins while a comparison waits for Chrome", () => {
  const recordOf = async (url: string) =>
    (await (await openStore()).open()).find((tab) => tab.url === url);

  /** The question starts a comparison before Chrome tells of the pin. */
  async function pinMeanwhile(url: string): Promise<void> {
    // A tab first seen in a group counts as put there by hand.
    await (await openStore()).write({ put: [{ ...(await recordOf(url))!, movedByHand: false }] });
    const asked = ask({ do: "look" });
    const pinned = pretend.person.pin(idOf(url), true);
    expect(await asked).toEqual({ ok: true, undo: null });
    await pinned;
  }

  test.each([
    ["alone", CEDAR],
    ["in a group", BIRCH],
  ])("isn't marked as moved by hand when it was %s", async (_, url) => {
    await begin();
    await pretend.person.open(CEDAR);
    await pinMeanwhile(url);
    expect(await recordOf(url)).toMatchObject({ pinned: true, movedByHand: false });
    await pretend.person.sound(idOf(ACME), true);
    expect((await recordOf(url))?.movedByHand).toBe(false);
  });

  test("is marked when they move it afterwards", async () => {
    await begin();
    await pretend.person.pin(idOf(ACME), true);
    await pinMeanwhile(BIRCH);
    await pretend.person.move(idOf(BIRCH), 0);
    expect(await recordOf(BIRCH)).toMatchObject({ pinned: true, index: 0, movedByHand: true });
  });
});

describe("when the computer last woke", () => {
  const awakeSince = async () => (await loadWatch(0)).awakeSince;

  test("is this start of Chrome, though saving it failed and then the code stopped", async () => {
    const { feature, rounds } = watcher();
    await begin();
    await pretend.tick(HOUR);
    pretend.quit();
    await pretend.restart({ restore: true });
    pretend.fail("storage.set");
    await start(feature);
    expectLogged(1);
    expect(rounds).toEqual([]);
    expect(await awakeSince()).toBe(NOON);

    pretend.stop();
    await start(feature);
    expect(rounds.map(({ watch }) => watch.awakeSince)).toEqual([NOON + HOUR]);

    await pretend.tick(HOUR);
    await start(feature);
    expect(await awakeSince()).toBe(NOON + HOUR);
  });

  test("is when Chrome started, and every round knows it", async () => {
    const { feature, rounds } = watcher();
    await begin(feature);
    await pretend.tick(HOUR);
    pretend.quit();
    await pretend.restart({ restore: true });
    await start(feature);
    expect(rounds.map(({ watch }) => watch.awakeSince)).toEqual([NOON, NOON + HOUR]);
  });

  test("isn't lost when the code stops right after the first comparison", async () => {
    await begin();
    await pretend.tick(HOUR);
    pretend.quit();
    await pretend.restart({ restore: true });
    pretend.stopAt("save", "after");
    await start();
    expect(await awakeSince()).toBe(NOON + HOUR);
  });

  test("doesn't change when only the background code starts again", async () => {
    await begin();
    await pretend.tick(HOUR);
    await start();
    expect(await awakeSince()).toBe(NOON);
  });

  test.each([
    ["more than two minutes late", 2 * MINUTE + 1, NOON + HOUR + 2 * MINUTE + 1],
    ["two minutes late", 2 * MINUTE, NOON],
  ])("is now when a check comes %s", async (_, late, expected) => {
    const { feature, rounds } = watcher();
    await begin(feature);
    await saveWatch({ ...(await loadWatch(0)), dueAt: NOON + HOUR });
    pretend.sleep(HOUR + late);
    await pretend.person.open(CEDAR);
    expect(await awakeSince()).toBe(expected);
    expect(rounds.at(-1)?.watch.awakeSince).toBe(expected);
  });

  test("can't be saved, so no feature runs until it is, but tabs are recorded", async () => {
    const { feature, rounds } = watcher();
    pretend = pretendChrome({ now: NOON, windows: [[{ url: ACME }]] });
    // The first save is the settings.
    pretend.fail("storage.set", undefined, 1);
    await start(feature);
    expectLogged(1);
    expect(rounds).toEqual([]);
    expect((await (await openStore()).open()).map((tab) => tab.url)).toEqual([ACME]);

    await pretend.tick(MINUTE);
    expect(rounds).toHaveLength(1);
    expect(await awakeSince()).toBe(NOON + MINUTE);
  });
});

describe("editing", () => {
  const shared = async () => (await loadSettings(0)).shared;

  test("two edits in one turn both survive", async () => {
    await begin();
    const [first, second] = await Promise.all([
      ask({ do: "edit", edit: linksJoin(true) }),
      ask({ do: "edit", edit: limits }),
    ]);
    expect([first.ok, second.ok]).toEqual([true, true]);
    expect(await shared()).toEqual({
      ...newShared(),
      changedAt: NOON + 1,
      linksJoinGroup: true,
      dormantAfter: 2 * HOUR,
      closeAfter: 24 * HOUR,
    });
  });

  test("is saved before it's answered", async () => {
    await begin();
    const answer = await ask({ do: "edit", edit: linksJoin(true) });
    pretend.stop();
    await pretend.settle();
    expect(answer.ok).toBe(true);
    expect((await shared()).linksJoinGroup).toBe(true);
  });
});

describe("restoring a settings file", () => {
  const prefs = { ask: "icon", findable: false } as const;
  const restore = { do: "restore", shared: { ...newShared(), closeAfter: null }, prefs } as const;

  test("a failed save leaves both the rules and profile choices alone", async () => {
    await begin();
    const before = await loadSettings(0);
    const store = await openStore();
    pretend.fail("storage.set", "The disk is full.", 1);

    expect(await ask(restore)).toEqual({ ok: false, problem: "not-saved" });
    expectLogged(1);
    expect(await loadSettings(0)).toEqual(before);
    expect(await store.undo()).toBeNull();
  });

  test("Undo after a worker restart puts the shared and local choices back together", async () => {
    await begin();
    const result = await ask(restore);
    expect(await loadSettings(0)).toMatchObject({ ...prefs, shared: { closeAfter: null } });
    if (!result.ok || result.undo === null) throw new Error("Expected an Undo for the restore.");

    pretend.stop();
    await start();
    const undo = { do: "undo", id: result.undo } as const;
    const restored = await loadSettings(0);
    pretend.fail("storage.set", "The disk is full.", 1);
    expect(await ask(undo)).toEqual({ ok: false, problem: "not-saved" });
    expectLogged(1);
    expect(await loadSettings(0)).toEqual(restored);

    expect(await ask(undo)).toMatchObject({ ok: true });
    expect(await loadSettings(0)).toMatchObject({
      ask: "card",
      findable: true,
      shared: { closeAfter: 3 * 24 * HOUR },
    });
  });

  test("restoring only this profile's choices leaves the shared revision alone", async () => {
    await begin();
    const before = await loadSettings(0);
    const watch = await loadWatch(0);
    const result = await ask({ ...restore, shared: before.shared });
    expect(await loadSettings(0)).toEqual({ ...before, ...prefs });
    expect(await loadWatch(0)).toEqual(watch);
    if (!result.ok || result.undo === null) throw new Error("Expected an Undo for the restore.");

    expect(await ask({ do: "undo", id: result.undo })).toMatchObject({ ok: true });
    expect(await loadSettings(0)).toEqual({ ...before, ask: "card", findable: true });
    expect(await loadWatch(0)).toEqual(watch);
  });
});

test("features run in the order that handles arriving tabs before outgoing links", () => {
  expect(features.map(({ name }) => name)).toEqual([
    "arriving",
    "move",
    "links",
    "questions",
    "welcome",
    "rules",
    "dormant",
    "order",
    "snooze",
    "closing",
    "elsewhere",
  ]);
});

test("move and popup card answers can take a turn of their own", async () => {
  const heard: unknown[] = [];
  await begin({
    name: "direct",
    direct(keeper, message, from) {
      return keeper.inTurn(async () => {
        heard.push([message, from]);
        return { ok: true, undo: null };
      });
    },
  });
  const move = { do: "move", key: "acme", to: "home" } as const;
  const card = { do: "card", key: "acme", answer: "gone" } as const;
  expect(await ask(move)).toEqual({ ok: true, undo: null });
  expect(await ask(card)).toEqual({ ok: true, undo: null });
  expect(heard).toEqual([
    [move, { page: null }],
    [card, { page: null }],
  ]);
});

test("an unhandled direct message cannot fall through to a queued handler", async () => {
  await begin({ name: "queued", answer: async () => ({ ok: true, undo: "wrong" }) });
  expect(await ask({ do: "move", key: "acme", to: "home" })).toEqual({
    ok: false,
    problem: "failed",
  });
});

test("only valid card answers for the sending tab reach a direct handler", async () => {
  const heard: unknown[] = [];
  await begin({
    name: "cards",
    direct(_, message, from) {
      heard.push([message, from]);
      return Promise.resolve({ ok: true, undo: null });
    },
  });
  const tabs = await (await openStore()).open();
  const { tabId, key } = tabs.find((tab) => tab.url === ACME)!;
  const card = { do: "card", key, answer: "once" };
  for (const invalid of [
    null,
    { do: "look" },
    { do: "move", key, to: "home" },
    { ...card, key: tabs.find((tab) => tab.url === BIRCH)!.key },
    { ...card, key: "missing" },
    { ...card, key: 2 },
    { ...card, answer: "invalid" },
    { ...card, answer: { move: 5 } },
    { ...card, answer: { move: "home", extra: true } },
    { ...card, extra: true },
  ]) {
    expect(await pretend.sendFrom(tabId, invalid)).toEqual({ ok: false, problem: "failed" });
  }
  const answers = ["once", "gone", "always", "edit-rule", "another-copy", { move: "home" }];
  for (const answer of answers) {
    expect(await pretend.sendFrom(tabId, { ...card, answer })).toEqual({ ok: true, undo: null });
  }
  expect(heard).toEqual(answers.map((answer) => [{ ...card, answer }, { page: tabId }]));
});

test("a message that isn't the background code's own goes to the first feature that takes it", async () => {
  const heard: unknown[] = [];
  const taker = (name: string, takes: string): Feature => ({
    name,
    answer(_, message) {
      heard.push([name, message.do]);
      return message.do === takes ? Promise.resolve({ ok: true, undo: name }) : undefined;
    },
  });
  await begin(watcher().feature, taker("a", "seen"), taker("b", "back"), taker("c", "back"));
  expect(await ask({ do: "back", key: "birch" })).toEqual({ ok: true, undo: "b" });
  expect(await ask({ do: "snooze", key: "birch", until: NOON })).toEqual({
    ok: false,
    problem: "failed",
  });
  expect(heard).toEqual([
    ["a", "back"],
    ["b", "back"],
    ["a", "snooze"],
    ["b", "snooze"],
    ["c", "snooze"],
  ]);
});

test('a page asking "Leave site?" doesn\'t stop other tabs being recorded', async () => {
  let isDue = true;
  const closer = watcher("closer", async ({ keeper, saved }) => {
    const tab = saved.find(({ url }) => url === BIRCH);
    if (!isDue || !tab) return false;
    isDue = false;
    pretend.asksBeforeLeaving(tab.tabId);
    const leaving = { to: "closed", why: { kind: "duplicate" }, closedAt: NOON } as const;
    await closeTabs(keeper, [{ key: tab.key, leaving }], () => true);
    return true;
  });
  await begin(closer.feature);
  const birch = idOf(BIRCH);
  await pretend.person.open(CEDAR, { active: false });
  await pretend.person.close(idOf(ACME));

  const store = await openStore();
  expect((await store.open()).map((tab) => tab.url).sort()).toEqual([BIRCH, CEDAR]);
  expect((await store.closed()).map((tab) => [tab.url, tab.why.kind])).toEqual([[ACME, "person"]]);

  await pretend.answerLeaving(birch, true);
  expect((await store.closed()).map((tab) => `${tab.url} ${tab.why.kind}`).sort()).toEqual([
    `${ACME} person`,
    `${BIRCH} duplicate`,
  ]);
});

test("a tab pinned after Chrome has answered a comparison isn't marked as moved", async () => {
  await begin();
  const tabId = idOf(ACME);
  // The pin's event arrives once the comparison has Chrome's answer, which shows the tab unpinned.
  let reads = 0;
  const moved = new (class extends Set<number> {
    override *[Symbol.iterator](): SetIterator<number> {
      yield* super.values();
      if (++reads === 2) this.add(tabId);
    }
  })();
  const keeper = await createKeeper(new Set(), moved);
  await keeper.sync();
  await setPinned(tabId, true);
  await keeper.sync();

  const acme = (await (await openStore()).open()).find((tab) => tab.url === ACME);
  expect([acme?.pinned, acme?.movedByHand]).toEqual([true, false]);
});

describe("a page that starts", () => {
  test("is listened for before the background code first waits", async () => {
    pretend = pretendChrome();
    const added = vi.spyOn(links, "onPageStart");
    await pretend.start(() => {
      startBackground();
      expect(added).toHaveBeenCalledOnce();
    });
    added.mockRestore();
  });

  test("gets the features a round once its arrival is saved", async () => {
    const { feature, rounds } = watcher();
    pretend = pretendChrome({ now: NOON, windows: [[{ url: ACME }]] });
    await saveSettings({ version: 1, installedAt: NOON, shared: newShared(), linksOn: true });
    const added = vi.spyOn(links, "onPageStart");
    await start(feature);
    const [hear] = added.mock.calls[0]!;
    added.mockRestore();
    const before = rounds.length;

    // By hand, so that no tab changes and nothing else asks for a round.
    hear({ tabId: idOf(ACME), asked: null, url: ACME, by: "app" });
    await pretend.settle();

    expect(rounds).toHaveLength(before + 1);
    expect(rounds.at(-1)?.saved.map((tab) => tab.arrival)).toEqual([{ asked: ACME, at: NOON }]);
  });
});
