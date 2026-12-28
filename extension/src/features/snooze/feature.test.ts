import type { Edit } from "@layby/shared";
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
import { openStore } from "../../chrome/store";
import * as chromeTabs from "../../chrome/tabs";
import { clearTimer, setTimer } from "../../chrome/timers";
import * as toolbar from "../../chrome/toolbar";
import { createKeeper } from "../../tabs/keeper";
import type { OpenTab, SavedTab, SnoozedTab } from "../../tabs/saved-tab";
import { startBackground } from "../../tabs/start";
import { type PretendChrome, type PretendTab, pretendChrome } from "../../testing/pretend-chrome";
import { bringBack } from "./bring-back";
import { snoozeFeature } from "./feature";

const NOON = Date.UTC(2026, 11, 29, 12);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const ELM = "https://elm.example/";
const NEW_TAB = "chrome://newtab/";
const REFUSED = 'Invalid url: "https://birch.example/".';

const done = { ok: true, undo: null };
const failed = { ok: false, problem: "failed" };
const gone = { ok: false, problem: "gone" };

let pretend: PretendChrome;
let logged: MockInstance<typeof console.error>;
let marks: MockInstance<typeof toolbar.markToolbar>;

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  marks = vi.spyOn(toolbar, "markToolbar");
});
afterEach(() => {
  pretend.remove();
  const unexpected = [...logged.mock.calls];
  vi.restoreAllMocks();
  expect(unexpected).toEqual([]);
});

function expectLogged(times: number): void {
  expect(logged).toHaveBeenCalledTimes(times);
  logged.mockClear();
}

const start = () => pretend.start(() => startBackground([snoozeFeature]));

async function begin(...windows: (PretendTab | string)[][]): Promise<void> {
  pretend = pretendChrome({
    now: NOON,
    windows: windows.map((tabs) =>
      tabs.map((tab) => (typeof tab === "string" ? { url: tab } : tab)),
    ),
  });
  await start();
}

/** Each window's addresses, from left to right. */
const bars = () =>
  [...Map.groupBy(pretend.tabs(), (tab) => tab.windowId).values()].map((tabs) =>
    tabs.map((tab) => tab.url),
  );

function live(url: string) {
  const [found, ...more] = pretend.tabs().filter((tab) => tab.url === url);
  if (!found || more.length > 0) throw new Error(`Expected one tab showing ${url}.`);
  return found;
}

const front = async () => {
  const id = await chromeTabs.currentTabId();
  return pretend.tabs().find((tab) => tab.tabId === id)?.url;
};

/** Every address with where it is, so that a tab in two lists or in none shows up. */
async function listed(): Promise<string[]> {
  const store = await openStore();
  const all = [...(await store.open()), ...(await store.snoozed()), ...(await store.closed())];
  return all.map((tab) => `${tab.url} ${tab.state}`).sort();
}

async function recordOf(url: string): Promise<SavedTab> {
  const store = await openStore();
  const all = [...(await store.open()), ...(await store.snoozed()), ...(await store.closed())];
  const [found, ...more] = all.filter((tab) => tab.url === url);
  if (!found || more.length > 0) throw new Error(`Expected one record for ${url}.`);
  return found;
}

async function change(url: string, changes: Partial<OpenTab>): Promise<void> {
  const record = await recordOf(url);
  if (record.state !== "open") throw new Error(`${url} isn't open.`);
  await (await openStore()).write({ put: [{ ...record, ...changes }] });
}

const savedUndo = async () => (await openStore()).undo();

async function snooze(url: string, until: number) {
  const answer = await ask({ do: "snooze", key: (await recordOf(url)).key, until });
  await pretend.settle();
  return answer;
}

/** Snoozes a tab, and gives the id that undoes it. */
async function snoozed(url: string, until = NOON + HOUR): Promise<string> {
  const answer = await snooze(url, until);
  if (!answer.ok || answer.undo === null) throw new Error(`${url} wasn't snoozed.`);
  return answer.undo;
}

async function back(url: string) {
  const answer = await ask({ do: "back", key: (await recordOf(url)).key });
  await pretend.settle();
  return answer;
}

async function undo(id: string) {
  const answer = await ask({ do: "undo", id });
  await pretend.settle();
  return answer;
}

describe("snoozing a tab", () => {
  test("closes it, and lists it once with the time it comes back", async () => {
    await begin([ACME, BIRCH]);
    const { key } = await recordOf(BIRCH);
    await snoozed(BIRCH);
    expect(bars()).toEqual([[ACME]]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} snoozed`]);
    expect(await recordOf(BIRCH)).toMatchObject({ key, snoozedAt: NOON, until: NOON + HOUR });
  });

  test("is refused for the last open tab in all windows, which stays open", async () => {
    await begin([ACME]);
    expect(await snooze(ACME, NOON + HOUR)).toEqual(failed);
    expect(bars()).toEqual([[ACME]]);
    expect(await recordOf(ACME)).toMatchObject({ state: "open", leaving: null });
    expect(await savedUndo()).toBeNull();
  });

  test("is allowed for the last tab of one window, and for one that is pinned, kept and in front", async () => {
    await begin([{ url: ACME, pinned: true }], [BIRCH]);
    await change(ACME, { kept: true });
    await snoozed(ACME);
    expect(bars()).toEqual([[BIRCH]]);
    expect(await listed()).toEqual([`${ACME} snoozed`, `${BIRCH} open`]);
  });

  test.each([
    ["is now", NOON],
    ["has passed", NOON - 1],
  ])("is refused when the time %s", async (_, until) => {
    await begin([ACME, BIRCH]);
    expect(await snooze(BIRCH, until)).toEqual(failed);
    expect(bars()).toEqual([[ACME, BIRCH]]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    expect(await savedUndo()).toBeNull();
  });

  test("leaves it open when Chrome refuses because of a drag", async () => {
    await begin([ACME, BIRCH]);
    pretend.drag(true);
    expect(await snooze(BIRCH, NOON + HOUR)).toEqual({ ok: false, problem: "dragging" });
    expect(bars()).toEqual([[ACME, BIRCH]]);
    expect(await recordOf(BIRCH)).toMatchObject({ state: "open", leaving: null });
    expect(await savedUndo()).toBeNull();
  });

  test.each([
    ["the undo", 0],
    ["why it's leaving", 1],
  ])("leaves it open when saving %s fails", async (_, after) => {
    await begin([ACME, BIRCH]);
    pretend.fail("save", undefined, after);
    expect(await snooze(BIRCH, NOON + HOUR)).toEqual({ ok: false, problem: "not-saved" });
    expectLogged(1);
    expect(bars()).toEqual([[ACME, BIRCH]]);
    expect(await recordOf(BIRCH)).toMatchObject({ state: "open", leaving: null });
    expect(await savedUndo()).toBeNull();
  });

  test.each([
    ["before", [[ACME, BIRCH]], "open"],
    ["after", [[ACME]], "snoozed"],
  ] as const)("shows it once when the code stops %s closing it", async (when, tabs, state) => {
    await begin([ACME, BIRCH]);
    pretend.stopAt("tabs.remove", when);
    void ask({ do: "snooze", key: (await recordOf(BIRCH)).key, until: NOON + HOUR });
    await pretend.settle();
    await start();
    expect(bars()).toEqual(tabs);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} ${state}`]);
    if (state === "open") return;
    await pretend.tick(HOUR);
    expect(bars()).toEqual([[ACME, BIRCH]]);
  });

  test("has nothing to do for one that is already gone", async () => {
    await begin([ACME, BIRCH]);
    const { key } = await recordOf(BIRCH);
    await pretend.person.close(live(BIRCH).tabId);
    expect(await ask({ do: "snooze", key, until: NOON + HOUR })).toEqual(gone);
    expect(await ask({ do: "snooze", key: "unknown", until: NOON + HOUR })).toEqual(gone);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} closed`]);
    expect(await savedUndo()).toBeNull();
  });

  test("answers gone when the person closes it at that moment", async () => {
    await begin([ACME, BIRCH]);
    const { key } = await recordOf(BIRCH);
    const { tabId } = live(BIRCH);
    const real = chromeTabs.liveTabs;
    let looks = 0;
    vi.spyOn(chromeTabs, "liveTabs").mockImplementation(() => {
      // The first look finds it open. Not awaited, because settling would wait for this look.
      if (++looks === 2) void pretend.person.close(tabId);
      return real();
    });
    expect(await ask({ do: "snooze", key, until: NOON + HOUR })).toEqual(gone);
    await pretend.settle();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} closed`]);
    expect(await savedUndo()).toBeNull();
  });

  test.each([
    ["leaves", true, [[ACME]], "snoozed"],
    ["stays", false, [[ACME, BIRCH]], "open"],
  ] as const)(
    'lets its page ask "Leave site?", and the person %s',
    async (_, isLeaving, tabs, state) => {
      await begin([ACME, BIRCH]);
      const { tabId } = live(BIRCH);
      pretend.asksBeforeLeaving(tabId);
      await snoozed(BIRCH);
      expect(bars()).toEqual([[ACME, BIRCH]]);
      await pretend.answerLeaving(tabId, isLeaving);
      expect(bars()).toEqual(tabs);
      expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} ${state}`]);
    },
  );

  test("keeps a blank tab too, which is forgotten when it's closed", async () => {
    await begin([ACME, NEW_TAB]);
    await snoozed(NEW_TAB);
    expect(await listed()).toEqual([`${NEW_TAB} snoozed`, `${ACME} open`]);
    await pretend.tick(HOUR);
    expect(bars()).toEqual([[ACME, NEW_TAB]]);
  });
});

describe("when a snooze ends", () => {
  test("the tab opens behind the current one at that moment, and the icon is marked", async () => {
    await begin([ACME, BIRCH, CEDAR]);
    const { key } = await recordOf(BIRCH);
    await change(BIRCH, { movedByHand: true });
    await snoozed(BIRCH);

    await pretend.tick(HOUR - 1);
    expect(bars()).toEqual([[ACME, CEDAR]]);
    expect(marks).not.toHaveBeenCalled();

    await pretend.tick(1);
    expect(bars()).toEqual([[ACME, CEDAR, BIRCH]]);
    expect(await front()).toBe(ACME);
    expect(marks.mock.calls).toEqual([[true]]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${CEDAR} open`]);
    expect(await recordOf(BIRCH)).toMatchObject({
      key,
      backAt: NOON + HOUR,
      lastUsed: NOON + HOUR,
      movedByHand: false,
    });
  });

  test("it leaves its old group, and one it had joined through a link", async () => {
    await begin([
      ACME,
      { url: BIRCH, group: { title: "Trees" } },
      { url: CEDAR, group: { title: "Trees" } },
      ELM,
    ]);
    await change(BIRCH, { joined: "Trees" });
    await snoozed(BIRCH);
    await pretend.tick(HOUR);
    expect(live(BIRCH).group).toBeNull();
    expect(await recordOf(BIRCH)).toMatchObject({ group: null, joined: null });
  });

  test.each([
    ["in the tab bar", null, true],
    ["in Layby", "person", true],
    ["by a rule", "rule", false],
  ] as const)("one pinned %s is pinned again: %s, %s", async (_, pinnedBy, pinned) => {
    await begin([ACME, { url: BIRCH, pinned: true }]);
    await change(BIRCH, { pinnedBy });
    await snoozed(BIRCH);
    await pretend.tick(HOUR);
    expect(live(BIRCH)).toMatchObject({ pinned, active: false });
    expect(await recordOf(BIRCH)).toMatchObject({
      pinned,
      pinnedBy: pinned ? pinnedBy : null,
      backAt: NOON + HOUR,
      movedByHand: false,
    });
    expect(await front()).toBe(ACME);
  });

  test("one the person kept is still kept", async () => {
    await begin([ACME, BIRCH]);
    await change(BIRCH, { kept: true });
    await snoozed(BIRCH);
    await pretend.tick(HOUR);
    expect(await recordOf(BIRCH)).toMatchObject({ kept: true, backAt: NOON + HOUR });
  });

  test("while Chrome was closed, the tab comes back at the next start", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    pretend.quit();
    await pretend.restart({ restore: true });
    pretend.sleep(2 * HOUR);
    await start();
    expect(bars()).toEqual([[ACME, BIRCH]]);
    expect(await front()).toBe(ACME);
    expect(marks.mock.calls).toEqual([[true]]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
  });

  test("a tab that Chrome restored itself isn't opened again", async () => {
    await begin([ACME, BIRCH, CEDAR]);
    await pretend.person.go(live(CEDAR).tabId);
    const { key } = await recordOf(BIRCH);
    pretend.stopAt("tabs.remove", "before");
    void ask({ do: "snooze", key, until: NOON + HOUR });
    await pretend.settle();
    // As if the snooze had finished, and Chrome crashed before it saved which tabs were open.
    const { tabId: _, ...tab } = (await recordOf(BIRCH)) as OpenTab;
    const away: SnoozedTab = { ...tab, state: "snoozed", snoozedAt: NOON, until: NOON + HOUR };
    await (await openStore()).write({ put: [away] });
    await pretend.restart({ restore: true });
    pretend.sleep(2 * HOUR);
    await start();
    expect(bars()).toEqual([[ACME, BIRCH, CEDAR]]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${CEDAR} open`]);
    expect((await recordOf(BIRCH)).key).toBe(key);
  });

  test("while the computer slept, the tab comes back when it wakes", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    pretend.sleep(5 * HOUR);
    await pretend.settle();
    expect(bars()).toEqual([[ACME, BIRCH]]);
    expect(await front()).toBe(ACME);
    expect(marks.mock.calls).toEqual([[true]]);
    expect(await recordOf(BIRCH)).toMatchObject({ backAt: NOON + 5 * HOUR });
  });

  test("the tab comes back though Chrome lost the timer and the code started again", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    await clearTimer("snooze");
    await start();
    await pretend.tick(HOUR);
    expect(bars()).toEqual([[ACME, BIRCH]]);
  });

  test("the tab comes back at its time though the timer went off early", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    await setTimer("snooze", NOON + MINUTE);
    await pretend.tick(HOUR - 1);
    expect(bars()).toEqual([[ACME]]);
    await pretend.tick(1);
    expect(bars()).toEqual([[ACME, BIRCH]]);
  });

  test("several come back at once, soonest first, and a later one at its own time", async () => {
    await begin([ACME, BIRCH, CEDAR, ELM]);
    await snoozed(ELM, NOON + 3 * HOUR);
    await snoozed(BIRCH, NOON + 2 * HOUR);
    await snoozed(CEDAR, NOON + HOUR);
    pretend.sleep(2 * HOUR);
    await pretend.settle();
    expect(bars()).toEqual([[ACME, CEDAR, BIRCH]]);
    expect(await recordOf(ELM)).toMatchObject({ state: "snoozed", until: NOON + 3 * HOUR });
    await pretend.tick(HOUR);
    expect(bars()).toEqual([[ACME, CEDAR, BIRCH, ELM]]);
    expect(await front()).toBe(ACME);
  });

  test("the tab opens in its old window, though another one is in front", async () => {
    await begin([ACME, BIRCH], [CEDAR]);
    await snoozed(BIRCH);
    await pretend.person.go(live(CEDAR).tabId);
    await pretend.tick(HOUR);
    expect(bars()).toEqual([[ACME, BIRCH], [CEDAR]]);
    expect(await front()).toBe(CEDAR);
    expect(live(BIRCH).active).toBe(false);
  });

  test("the tab opens in the current window when its own has gone", async () => {
    await begin([BIRCH, ELM], [ACME]);
    await snoozed(BIRCH);
    await pretend.person.closeWindow(live(ELM).windowId);
    await pretend.tick(HOUR);
    expect(bars()).toEqual([[ACME, BIRCH]]);
    expect(await front()).toBe(ACME);
  });

  test("the tab stays snoozed while no window is open, and comes back with the next one", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    await pretend.person.closeWindow(live(ACME).windowId);
    await pretend.tick(HOUR);
    expect(bars()).toEqual([]);
    expect(await recordOf(BIRCH)).toMatchObject({ state: "snoozed", until: NOON + HOUR });
    expect(marks).not.toHaveBeenCalled();

    await pretend.person.openWindow([CEDAR]);
    expect(bars()).toEqual([[CEDAR, BIRCH]]);
    expect(await front()).toBe(CEDAR);
  });

  test("an address Chrome refuses stays snoozed, and is tried again in an hour", async () => {
    await begin([ACME, BIRCH, CEDAR]);
    await snoozed(BIRCH, NOON + HOUR - 1);
    await snoozed(CEDAR);
    const before = await recordOf(BIRCH);
    pretend.fail("tabs.create", REFUSED);
    pretend.sleep(HOUR);
    await pretend.settle();
    expect(bars()).toEqual([[ACME, CEDAR]]);
    expect(await recordOf(BIRCH)).toEqual({ ...before, until: NOON + 2 * HOUR });

    await pretend.tick(HOUR - 1);
    expect(bars()).toEqual([[ACME, CEDAR]]);
    await pretend.tick(1);
    expect(bars()).toEqual([[ACME, CEDAR, BIRCH]]);
    expect(await front()).toBe(ACME);
  });

  test("the icon is marked only once the refused tab has come back", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    pretend.fail("tabs.create", REFUSED);
    await pretend.tick(HOUR);
    expect(marks).not.toHaveBeenCalled();
    await pretend.tick(HOUR);
    expect(bars()).toEqual([[ACME, BIRCH]]);
    expect(marks.mock.calls).toEqual([[true]]);
  });

  test("the tab waits while the person drags one, and comes back right after", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    const before = await recordOf(BIRCH);
    pretend.drag(true);
    await pretend.tick(HOUR);
    expect(bars()).toEqual([[ACME]]);
    expect(await recordOf(BIRCH)).toEqual(before);
    expect(marks).not.toHaveBeenCalled();

    pretend.drag(false);
    await pretend.tick(SECOND);
    expect(bars()).toEqual([[ACME, BIRCH]]);
    expect(await front()).toBe(ACME);
    expect(marks.mock.calls).toEqual([[true]]);
  });

  test("a tab that can't be opened for another reason is tried again in a minute", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    pretend.fail("tabs.create", "Something else went wrong.");
    await pretend.tick(HOUR);
    // Once with Chrome's own words, and once for the round.
    expectLogged(2);
    expect(bars()).toEqual([[ACME]]);
    expect(await recordOf(BIRCH)).toMatchObject({ state: "snoozed", until: NOON + HOUR });
    await pretend.tick(MINUTE - 1);
    expect(bars()).toEqual([[ACME]]);
    await pretend.tick(1);
    expect(bars()).toEqual([[ACME, BIRCH]]);
  });

  test("a tab that can't be opened doesn't hold up the next, whose arrival tries it again", async () => {
    await begin([ACME, BIRCH, CEDAR]);
    await snoozed(BIRCH, NOON + HOUR - 1);
    await snoozed(CEDAR);
    pretend.fail("tabs.create", "Something else went wrong.");
    pretend.sleep(HOUR);
    await pretend.settle();
    expectLogged(2);
    expect(bars()).toEqual([[ACME, CEDAR, BIRCH]]);
    expect(marks.mock.calls).toEqual([[true], [true]]);
  });

  test("a failed save opens nothing, and it's tried again in a minute", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    // By then the undo has been forgotten, which is a save of its own.
    await pretend.tick(HOUR - 1);
    pretend.fail("save");
    await pretend.tick(1);
    expectLogged(2);
    expect(bars()).toEqual([[ACME]]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} snoozed`]);
    await pretend.tick(MINUTE);
    expect(bars()).toEqual([[ACME, BIRCH]]);
  });

  test("the icon isn't marked for a tab that couldn't be saved and was closed again", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    await pretend.tick(HOUR - 1);
    // The first save says it's reopening.
    pretend.fail("save", undefined, 1);
    // Closing it starts another try at once, which Chrome refuses.
    pretend.fail("tabs.create", "Something else went wrong.", 1);
    await pretend.tick(1);
    expect(logged).toHaveBeenCalled();
    logged.mockClear();
    expect(bars()).toEqual([[ACME]]);
    expect(marks).not.toHaveBeenCalled();

    await pretend.tick(MINUTE);
    expect(bars()).toEqual([[ACME, BIRCH]]);
    expect(marks.mock.calls).toEqual([[true]]);
  });

  test("the tab is shown once when it opened, but couldn't be saved or closed again", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    await pretend.tick(HOUR - 1);
    // The first save says it's reopening.
    pretend.fail("save", undefined, 1);
    pretend.fail("tabs.remove");
    await pretend.tick(1);
    expectLogged(2);
    expect(bars()).toEqual([[ACME, BIRCH]]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    expect(marks.mock.calls).toEqual([[true]]);
  });

  test.each(["before", "after"] as const)(
    "the tab is shown once when the code stops %s opening it",
    async (when) => {
      await begin([ACME, BIRCH]);
      await snoozed(BIRCH);
      pretend.stopAt("tabs.create", when);
      await pretend.tick(HOUR);
      await start();
      expect(bars()).toEqual([[ACME, BIRCH]]);
      expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
      expect(await recordOf(BIRCH)).toMatchObject({ backAt: NOON + HOUR });
      expect(await front()).toBe(ACME);
    },
  );
});

describe("a return cut short when the code stops", () => {
  const stops = [
    ["after opening the tab", "tabs.create", "after"],
    ["before pinning it", "tabs.update", "before"],
    ["after pinning it", "tabs.update", "after"],
  ] as const;

  test.each(stops)("%s still leaves it kept and pinned", async (_, call, when) => {
    await begin([ACME, { url: BIRCH, pinned: true }]);
    await change(BIRCH, { kept: true, pinnedBy: "person" });
    await snoozed(BIRCH);
    pretend.stopAt(call, when);
    await pretend.tick(HOUR);
    await start();
    expect(live(BIRCH)).toMatchObject({ pinned: true, active: false });
    expect(await recordOf(BIRCH)).toMatchObject({
      state: "open",
      kept: true,
      pinned: true,
      pinnedBy: "person",
      movedByHand: false,
      moving: false,
      backAt: NOON + HOUR,
    });
    expect(await front()).toBe(ACME);
    expect(marks.mock.calls.at(-1)).toEqual([true]);
  });

  test.each([
    ["in the tab bar", null, true],
    ["by a rule", "rule", false],
  ] as const)("still treats one pinned %s as usual", async (_, pinnedBy, pinned) => {
    await begin([ACME, { url: BIRCH, pinned: true }]);
    await change(BIRCH, { pinnedBy });
    await snoozed(BIRCH);
    pretend.stopAt("tabs.create", "after");
    await pretend.tick(HOUR);
    await start();
    expect(live(BIRCH).pinned).toBe(pinned);
    expect(await recordOf(BIRCH)).toMatchObject({ pinned, pinnedBy: null, movedByHand: false });
  });

  test("marks the icon at the next start, and only then", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    pretend.stopAt("tabs.create", "after");
    await pretend.tick(HOUR);
    expect(marks).not.toHaveBeenCalled();
    await start();
    expect(marks.mock.calls).toEqual([[true]]);
    await start();
    expect(marks.mock.calls).toEqual([[true]]);
  });

  test("marks the icon at the next start when the code stops just before marking it", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    pretend.stopAt("action.setBadgeBackgroundColor", "before");
    await pretend.tick(HOUR);
    expect(await recordOf(BIRCH)).toMatchObject({ state: "open" });

    marks.mockClear();
    await start();
    expect(marks.mock.calls).toEqual([[true]]);
  });

  test("a pin refused during a drag is made once the drag ends", async () => {
    await begin([ACME, { url: BIRCH, pinned: true }]);
    await change(BIRCH, { pinnedBy: "person" });
    await snoozed(BIRCH);
    pretend.stopAt("tabs.update", "before");
    await pretend.tick(HOUR);
    pretend.drag(true);
    await start();
    expect(live(BIRCH).pinned).toBe(false);

    pretend.drag(false);
    await pretend.tick(SECOND);
    expect(live(BIRCH).pinned).toBe(true);
    expect(await recordOf(BIRCH)).toMatchObject({ pinned: true, pinnedBy: "person" });
  });

  test("doesn't mark the icon for one the person opened now", async () => {
    await begin([ACME, { url: BIRCH, pinned: true }]);
    await change(BIRCH, { kept: true });
    await snoozed(BIRCH);
    const { key } = await recordOf(BIRCH);
    pretend.stopAt("tabs.create", "after");
    void ask({ do: "back", key });
    await pretend.settle();
    await start();
    expect(await recordOf(BIRCH)).toMatchObject({ state: "open", kept: true, pinned: true });
    expect(marks).not.toHaveBeenCalled();
  });
});

describe("opening a snoozed tab now", () => {
  test("puts it behind the current one without marking the icon", async () => {
    await begin([ACME, BIRCH, CEDAR]);
    await snoozed(BIRCH);
    expect(await back(BIRCH)).toEqual({ ok: true, undo: expect.any(String) });
    expect(bars()).toEqual([[ACME, CEDAR, BIRCH]]);
    expect(await front()).toBe(ACME);
    expect(marks).not.toHaveBeenCalled();
    expect(await recordOf(BIRCH)).toMatchObject({ state: "open", backAt: NOON });
    await pretend.tick(HOUR);
    expect(bars()).toEqual([[ACME, CEDAR, BIRCH]]);
    expect(marks).not.toHaveBeenCalled();
  });

  test("can be undone, and then it comes back at its time", async () => {
    await begin([ACME, { url: BIRCH, group: { title: "Trees" } }]);
    await snoozed(BIRCH);
    const before = await recordOf(BIRCH);
    const answer = await back(BIRCH);
    if (!answer.ok || answer.undo === null) throw new Error("It didn't open.");
    expect(await undo(answer.undo)).toEqual(done);
    expect(bars()).toEqual([[ACME]]);
    expect(await recordOf(BIRCH)).toEqual(before);
    await pretend.tick(HOUR);
    expect(bars()).toEqual([[ACME, BIRCH]]);
  });

  test("answers why when Chrome refuses the address, and tries again in an hour", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH, NOON + 9 * HOUR);
    // By then the undo has been forgotten, and its timer would hide that none was set for the retry.
    await pretend.tick(10 * MINUTE);
    pretend.fail("tabs.create", REFUSED);
    expect(await back(BIRCH)).toEqual({ ok: false, problem: "cannot-open" });
    expect(await savedUndo()).toBeNull();
    const until = NOON + 10 * MINUTE + HOUR;
    expect(await recordOf(BIRCH)).toMatchObject({ state: "snoozed", until });
    await pretend.tick(HOUR - 1);
    expect(bars()).toEqual([[ACME]]);
    await pretend.tick(1);
    expect(bars()).toEqual([[ACME, BIRCH]]);
  });

  test("answers gone for one that isn't snoozed, and keeps the last undo", async () => {
    await begin([ACME, BIRCH]);
    const id = await snoozed(BIRCH);
    expect(await back(ACME)).toEqual(gone);
    expect(await ask({ do: "back", key: "unknown" })).toEqual(gone);
    expect(bars()).toEqual([[ACME]]);
    expect((await savedUndo())?.id).toBe(id);
  });
});

describe("bringing back several by their keys", () => {
  test("opens each one, and answers with the first problem", async () => {
    await begin([ACME, BIRCH, CEDAR]);
    await snoozed(BIRCH);
    await snoozed(CEDAR);
    const keys = [(await recordOf(BIRCH)).key, (await recordOf(CEDAR)).key];
    const id = (await savedUndo())?.id;
    const keeper = await createKeeper();
    expect(await bringBack(keeper, ["unknown", ...keys])).toEqual(gone);
    await pretend.settle();
    expect(bars()).toEqual([[ACME, BIRCH, CEDAR]]);
    expect((await savedUndo())?.id).toBe(id);
  });

  test("opens nothing when Chrome has restored the tab since", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    const { key } = await recordOf(BIRCH);
    pretend.stop();
    await pretend.settle();
    const restored = await pretend.person.reopenLast();
    expect(await bringBack(await createKeeper(new Set([restored])), [key])).toEqual(gone);
    expect(bars()).toEqual([[ACME, BIRCH]]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
  });

  test("opens nothing when no window is open", async () => {
    await begin([ACME, BIRCH]);
    await snoozed(BIRCH);
    const before = await recordOf(BIRCH);
    await pretend.person.closeWindow(live(ACME).windowId);
    // Chrome isn't even asked, because it would open a window in front.
    pretend.fail("tabs.create");
    expect(await bringBack(await createKeeper(), [before.key])).toEqual(gone);
    expect(await recordOf(BIRCH)).toEqual(before);
  });
});

test("undoing a snooze puts the tab back in its place, group and state", async () => {
  await begin([
    ACME,
    { url: ELM, group: { title: "Trees", color: "green" } },
    { url: BIRCH, group: { title: "Trees", color: "green" } },
    { url: CEDAR, group: { title: "Trees", color: "green" } },
  ]);
  const state = { kept: true, movedByHand: true, joined: "Trees" };
  await change(BIRCH, state);
  const { key, group } = await recordOf(BIRCH);
  const id = await snoozed(BIRCH);
  expect(await undo(id)).toEqual(done);
  expect(bars()).toEqual([[ACME, ELM, BIRCH, CEDAR]]);
  expect(await recordOf(BIRCH)).toMatchObject({
    key,
    state: "open",
    group,
    backAt: null,
    ...state,
  });
  expect(await front()).toBe(ACME);

  await pretend.tick(HOUR);
  expect(bars()).toEqual([[ACME, ELM, BIRCH, CEDAR]]);
  expect(marks).not.toHaveBeenCalled();
});

test("undoing the snooze of a tab pinned in Layby pins it again", async () => {
  await begin([ACME, { url: ELM, pinned: true }, { url: BIRCH, pinned: true }]);
  await change(ELM, { pinnedBy: "person" });
  const id = await snoozed(ELM);
  expect(await undo(id)).toEqual(done);
  expect(bars()).toEqual([[ELM, BIRCH, ACME]]);
  expect(await recordOf(ELM)).toMatchObject({ pinned: true, pinnedBy: "person" });
});

test("opening the popup clears the mark", async () => {
  await begin([ACME]);
  expect(await ask({ do: "seen" })).toEqual(done);
  expect(marks.mock.calls).toEqual([[false]]);
});

describe("the snooze shortcut", () => {
  test("opens the popup at the snooze view", async () => {
    await begin([ACME]);
    await pretend.person.command("snooze");
    expect(await toolbar.popupView()).toBe("snooze");
  });

  test("only logs it when Chrome can't open the popup", async () => {
    await begin([ACME]);
    pretend.fail("action.openPopup");
    await pretend.person.command("snooze");
    expectLogged(1);
    expect(await toolbar.popupView()).toBeNull();
  });
});

test("a message for another feature is left to it", async () => {
  await begin([ACME]);
  const edit: Edit = { type: "links-join", on: true };
  expect(snoozeFeature.answer?.(await createKeeper(), { do: "edit", edit })).toBeUndefined();
});

test("a round with nothing due changes nothing in Chrome and saves nothing", async () => {
  await begin([ACME, BIRCH, CEDAR]);
  await snoozed(BIRCH);
  const before = { bars: bars(), listed: await listed(), record: await recordOf(BIRCH) };
  const calls = [
    "save",
    "storage.set",
    "alarms.create",
    "tabs.create",
    "tabs.remove",
    "tabs.update",
    "tabs.move",
  ] as const;
  // Any of these would now fail, and be logged.
  for (const call of calls) pretend.fail(call);
  await ask({ do: "look" });
  await pretend.settle();
  expect({ bars: bars(), listed: await listed(), record: await recordOf(BIRCH) }).toEqual(before);
  expect(marks).not.toHaveBeenCalled();
});
