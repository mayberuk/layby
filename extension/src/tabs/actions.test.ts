import { newShared, type Edit, type Shared } from "@layby/shared";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type MockInstance,
  test,
  vi,
} from "vite-plus/test";
import { loadSettings } from "../chrome/settings";
import { openStore } from "../chrome/store";
import { type PretendChrome, type PretendTab, pretendChrome } from "../testing/pretend-chrome";
import { answer } from "./actions";
import { noticeStaying } from "./close";
import { createKeeper, type Keeper } from "./keeper";
import type { Ask, Problem } from "./messages";
import type { ClosedTab, OpenTab, SavedTab, SnoozedTab } from "./saved-tab";

const NOON = Date.UTC(2026, 11, 29, 12);
const HOUR = 60 * 60_000;
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const DOGWOOD = "https://dogwood.example/";
const SCRIPT = "javascript:void 0";

const done = { ok: true, undo: null };
const refused = (problem: Problem) => ({ ok: false, problem });
const withUndo = { ok: true, undo: expect.any(String) as string };

let pretend: PretendChrome;
let keeper: Keeper;
let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  pretend.remove();
  const unexpected = logged.mock.calls;
  vi.restoreAllMocks();
  expect(unexpected).toEqual([]);
});

function expectLogged(times: number): void {
  expect(logged).toHaveBeenCalledTimes(times);
  logged.mockClear();
}

const closedTab = (key: string, url: string, changes: Partial<ClosedTab> = {}): ClosedTab => ({
  key,
  version: 1,
  state: "closed",
  url,
  title: "Saved",
  windowId: 7,
  index: 0,
  pinned: true,
  group: { id: 5, title: "Trees", color: "green", collapsed: false },
  active: false,
  openedAt: NOON - 9 * HOUR,
  lastUsed: NOON - 8 * HOUR,
  kept: true,
  pinnedBy: "rule",
  movedByHand: true,
  dormant: true,
  fromApp: true,
  askedForCopy: false,
  audible: false,
  joined: null,
  backAt: null,
  closedAt: NOON - HOUR,
  why: { kind: "unused", ms: 7 * HOUR },
  ...changes,
});
const birch = closedTab("birch", BIRCH);
const cedar = closedTab("cedar", CEDAR, { closedAt: NOON - 1000, why: { kind: "person" } });

const compare = () => keeper.inTurn(() => keeper.sync());

async function begin(...windows: (PretendTab | string)[][]): Promise<void> {
  pretend = pretendChrome({
    now: NOON,
    windows: windows.map((tabs) =>
      tabs.map((tab) => (typeof tab === "string" ? { url: tab } : tab)),
    ),
  });
  keeper = noticeStaying(await createKeeper());
  await compare();
}

async function put(...tabs: SavedTab[]): Promise<void> {
  await (await openStore()).write({ put: tabs });
}

const act = (message: Ask) => answer(keeper, message);
const savedUndo = async () => (await openStore()).undo();
const closedList = async () => (await openStore()).closed();
const openList = async () => (await openStore()).open();

async function openRecord(url: string): Promise<OpenTab> {
  const [record, ...more] = (await openList()).filter((tab) => tab.url === url);
  if (!record || more.length > 0) throw new Error(`Expected one open record for ${url}.`);
  return record;
}

const tabOf = (url: string) => {
  const found = pretend.tabs().find((tab) => tab.url === url);
  if (!found) throw new Error(`No tab shows ${url}.`);
  return found;
};

const urls = () => pretend.tabs().map((tab) => tab.url);

/** Everything a page can see, except the undo. */
const state = async () => ({
  open: await openList(),
  closed: await closedList(),
  tabs: pretend.tabs(),
});

test("looking records the tabs Chrome has now", async () => {
  await begin([ACME, BIRCH]);
  await pretend.person.close(tabOf(BIRCH).tabId);
  expect(await act({ do: "look" })).toEqual(done);
  expect((await openList()).map((tab) => tab.url)).toEqual([ACME]);
  expect((await closedList()).map((tab) => tab.url)).toEqual([BIRCH]);
});

test("going to a tab brings it to the front", async () => {
  await begin([ACME, BIRCH]);
  const { key } = await openRecord(BIRCH);
  expect(await act({ do: "go", key })).toEqual(done);
  expect(pretend.tabs().map((tab) => tab.active)).toEqual([false, true]);
});

test("a setting of this profile alone is saved beside the rest", async () => {
  await begin([ACME]);
  const before = await loadSettings(NOON);
  expect(await answer(keeper, { do: "prefer", prefs: { findable: false } })).toEqual(done);
  await answer(keeper, { do: "prefer", prefs: { ask: "icon" } });
  expect(await loadSettings(NOON)).toEqual({ ...before, findable: false, ask: "icon" });
});

describe("pinning", () => {
  test("pins the tab for the person, and can be undone", async () => {
    await begin([ACME, BIRCH]);
    const before = await openRecord(BIRCH);
    const result = await act({ do: "pin", key: before.key, pinned: true });
    expect(result).toEqual(withUndo);
    expect(pretend.tabs().map((tab) => [tab.url, tab.pinned])).toEqual([
      [BIRCH, true],
      [ACME, false],
    ]);
    expect(await openRecord(BIRCH)).toEqual({
      ...before,
      pinned: true,
      pinnedBy: "person",
      index: 0,
    });
    expect(await savedUndo()).toEqual({
      id: result.ok && result.undo,
      madeAt: NOON,
      before: [before],
    });
  });

  test("unpins the tab, and nobody has pinned it", async () => {
    await begin([{ url: BIRCH, pinned: true }, ACME]);
    await put({ ...(await openRecord(BIRCH)), pinnedBy: "person" });
    const before = await openRecord(BIRCH);
    expect(await act({ do: "pin", key: before.key, pinned: false })).toEqual(withUndo);
    expect(tabOf(BIRCH).pinned).toBe(false);
    expect(await openRecord(BIRCH)).toMatchObject({ pinned: false, pinnedBy: null });
    expect((await savedUndo())?.before).toEqual([before]);
  });

  test("remembers the place the tab is in now, not where it was last seen", async () => {
    await begin([ACME, BIRCH, CEDAR]);
    const { key } = await openRecord(BIRCH);
    await pretend.person.move(tabOf(BIRCH).tabId, 2);
    await act({ do: "pin", key, pinned: true });
    expect((await savedUndo())?.before).toMatchObject([{ key, index: 2 }]);
  });
});

describe("keeping", () => {
  test.each([true, false])("saves the mark %s, and changes nothing else", async (kept) => {
    await begin([ACME, BIRCH]);
    const before = { ...(await openRecord(BIRCH)), kept: !kept };
    await put(before);
    expect(await act({ do: "keep", key: before.key, kept })).toEqual(done);
    expect(await openRecord(BIRCH)).toEqual({ ...before, kept });
    expect((await openRecord(ACME)).kept).toBe(false);
  });

  test("that can't be saved answers not-saved", async () => {
    await begin([ACME]);
    const before = await openRecord(ACME);
    pretend.fail("save");
    expect(await act({ do: "keep", key: before.key, kept: true })).toEqual(refused("not-saved"));
    expectLogged(1);
    expect(await openRecord(ACME)).toEqual(before);
  });
});

describe("editing", () => {
  const joining: Edit = { type: "links-join", on: true };
  const shared = async (): Promise<Shared> => (await loadSettings(0)).shared;

  test("saves the new value with a later time, and can be undone", async () => {
    await begin([ACME]);
    const result = await act({ do: "edit", edit: joining });
    expect(result).toEqual(withUndo);
    expect(await loadSettings(0)).toEqual({
      version: 1,
      installedAt: NOON,
      shared: { ...newShared(), changedAt: NOON, linksJoinGroup: true },
    });
    expect(await savedUndo()).toEqual({
      id: result.ok && result.undo,
      madeAt: NOON,
      before: [],
      shared: newShared(),
    });
  });

  test("that changes nothing has nothing to undo, and keeps the last undo", async () => {
    await begin([ACME]);
    await act({ do: "edit", edit: joining });
    const [value, undo] = [await shared(), await savedUndo()];
    expect(await act({ do: "edit", edit: joining })).toEqual(done);
    expect(await shared()).toEqual(value);
    expect(await savedUndo()).toEqual(undo);
  });

  test.each([
    ["the undo", () => pretend.fail("save")],
    ["when it was made", () => pretend.fail("storage.set")],
    ["the new value", () => pretend.fail("storage.set", undefined, 1)],
  ])("answers not-saved when %s can't be saved, and changes nothing", async (_, break_) => {
    await begin([ACME]);
    await act({ do: "edit", edit: joining });
    const [value, undo] = [await shared(), await savedUndo()];
    break_();
    const edit: Edit = { type: "limits", dormantAfter: null, closeAfter: null };
    expect(await act({ do: "edit", edit })).toEqual(refused("not-saved"));
    expectLogged(1);
    expect(await shared()).toEqual(value);
    expect(await savedUndo()).toEqual(undo);
  });
});

describe("reopening", () => {
  test("takes the older of two records with one address when that's the one asked for", async () => {
    await begin([ACME]);
    const newer = { ...cedar, url: BIRCH };
    await put(birch, newer);
    await act({ do: "reopen", key: "birch", windowId: tabOf(ACME).windowId });
    expect((await openRecord(BIRCH)).key).toBe("birch");
    expect(await closedList()).toEqual([newer]);
  });

  test("opens the tab behind, at the end of the window asked for, as if it were new", async () => {
    await begin([{ url: ACME, active: true }], [DOGWOOD]);
    await put(birch, cedar);
    const { windowId } = tabOf(ACME);
    const result = await act({ do: "reopen", key: "birch", windowId });
    expect(result).toEqual(withUndo);

    const tab = tabOf(BIRCH);
    expect(pretend.tabs()).toMatchObject([
      { url: ACME, windowId, active: true },
      { url: BIRCH, windowId, active: false, pinned: false, group: null },
      { url: DOGWOOD },
    ]);
    const { closedAt: _closedAt, why: _why, ...known } = birch;
    expect(await openRecord(BIRCH)).toEqual({
      ...known,
      state: "open",
      tabId: tab.tabId,
      windowId,
      index: 1,
      pinned: false,
      group: null,
      kept: false,
      pinnedBy: null,
      movedByHand: false,
      dormant: false,
      lastUsed: NOON,
      leaving: null,
      moving: false,
      notBefore: null,
      title: expect.any(String) as string,
    });
    expect(await closedList()).toEqual([cedar]);
    expect(await savedUndo()).toEqual({
      id: result.ok && result.undo,
      madeAt: NOON,
      before: [birch],
    });
  });

  test("opens in the current window when the one asked for has gone", async () => {
    await begin([ACME]);
    await put(birch);
    expect(await act({ do: "reopen", key: "birch", windowId: 7 })).toEqual(withUndo);
    expect(tabOf(BIRCH).windowId).toBe(tabOf(ACME).windowId);
    expect(await closedList()).toEqual([]);
  });

  test("an address Chrome won't open stays listed, with nothing to undo", async () => {
    await begin([ACME]);
    const script = closedTab("script", SCRIPT);
    await put(script);
    const { windowId } = tabOf(ACME);
    expect(await act({ do: "reopen", key: "script", windowId })).toEqual(refused("cannot-open"));
    expect(urls()).toEqual([ACME]);
    expect(await closedList()).toStrictEqual([script]);
    expect(await savedUndo()).toBeNull();
  });
});

describe("the closed list", () => {
  test("loses the tab that's removed, which can be undone", async () => {
    await begin([ACME]);
    await put(birch, cedar);
    const result = await act({ do: "remove", key: "birch" });
    expect(result).toEqual(withUndo);
    expect(await closedList()).toEqual([cedar]);
    expect(await savedUndo()).toEqual({
      id: result.ok && result.undo,
      madeAt: NOON,
      before: [birch],
    });
  });

  test("loses every tab when it's cleared, but no snoozed or open one", async () => {
    await begin([ACME]);
    const { closedAt: _closedAt, why: _why, ...common } = closedTab("snoozed", DOGWOOD);
    const snoozed: SnoozedTab = {
      ...common,
      state: "snoozed",
      snoozedAt: NOON - HOUR,
      until: NOON + HOUR,
    };
    await put(birch, cedar, snoozed);
    expect(await act({ do: "clear" })).toEqual(withUndo);
    expect(await closedList()).toEqual([]);
    expect((await openList()).map((tab) => tab.url)).toEqual([ACME]);
    expect(await (await openStore()).get(["snoozed"])).toEqual([snoozed]);
    expect((await savedUndo())?.before).toEqual([cedar, birch]);
  });

  test("clearing an empty list keeps the last undo", async () => {
    await begin([ACME]);
    await put(birch);
    await act({ do: "remove", key: "birch" });
    const before = await savedUndo();
    expect(await act({ do: "clear" })).toEqual(done);
    expect(await savedUndo()).toEqual(before);
  });
});

test("undoing puts a removed tab back", async () => {
  await begin([ACME]);
  await put(birch);
  const result = await act({ do: "remove", key: "birch" });
  const id = (result.ok && result.undo) || "";
  expect(await act({ do: "undo", id })).toEqual(done);
  expect(await closedList()).toEqual([birch]);
});

describe("what can't be done", () => {
  test.each<[string, (open: string) => Ask]>([
    ["go to no such tab", () => ({ do: "go", key: "none" })],
    ["go to a closed tab", () => ({ do: "go", key: "birch" })],
    ["keep no such tab", () => ({ do: "keep", key: "none", kept: true })],
    ["keep a closed tab", () => ({ do: "keep", key: "birch", kept: true })],
    ["pin no such tab", () => ({ do: "pin", key: "none", pinned: true })],
    ["pin a closed tab", () => ({ do: "pin", key: "birch", pinned: true })],
    ["reopen no such tab", () => ({ do: "reopen", key: "none", windowId: tabOf(ACME).windowId })],
    ["reopen an open tab", (key) => ({ do: "reopen", key, windowId: tabOf(ACME).windowId })],
    ["remove no such tab", () => ({ do: "remove", key: "none" })],
    ["remove an open tab", (key) => ({ do: "remove", key })],
    ["undo something else", () => ({ do: "undo", id: "none" })],
  ])("to %s answers gone, and changes nothing", async (_, message) => {
    await begin([ACME]);
    await put(birch);
    const before = await state();
    const { key } = await openRecord(ACME);
    expect(await act(message(key))).toEqual(refused("gone"));
    expect(await state()).toEqual(before);
    expect(await savedUndo()).toBeNull();
  });

  test("to pin a tab that has just gone answers gone", async () => {
    await begin([ACME, BIRCH]);
    const { key } = await openRecord(BIRCH);
    await pretend.person.close(tabOf(BIRCH).tabId);
    expect(await act({ do: "pin", key, pinned: true })).toEqual(refused("gone"));
    expect(await savedUndo()).toBeNull();
  });

  const changes: [string, (acme: string) => Ask][] = [
    ["go", (key) => ({ do: "go", key })],
    ["pin", (key) => ({ do: "pin", key, pinned: true })],
    ["reopen", () => ({ do: "reopen", key: "birch", windowId: tabOf(ACME).windowId })],
  ];

  test.each(changes)("to %s during a drag answers dragging", async (_, message) => {
    await begin([CEDAR, ACME]);
    await put(birch);
    const before = await state();
    const { key } = await openRecord(ACME);
    pretend.drag(true);
    expect(await act(message(key))).toEqual(refused("dragging"));
    expect(await state()).toEqual(before);
    expect(await savedUndo()).toBeNull();
  });

  test.each(changes)("to %s when Chrome fails answers failed", async (_, message) => {
    await begin([CEDAR, ACME]);
    await put(birch);
    const before = await state();
    const { key } = await openRecord(ACME);
    pretend.fail("tabs.update");
    pretend.fail("tabs.create");
    expect(await act(message(key))).toEqual(refused("failed"));
    expectLogged(1);
    expect(await state()).toEqual(before);
    expect(await savedUndo()).toBeNull();
  });

  test("to look when Chrome fails answers failed", async () => {
    await begin([ACME]);
    pretend.fail("tabs.query");
    expect(await act({ do: "look" })).toEqual(refused("failed"));
    expectLogged(1);
  });
});

test("to do what no feature takes answers failed", async () => {
  await begin([ACME]);
  expect(await act({ do: "seen" })).toEqual(refused("failed"));
});

describe("a failed save", () => {
  /** Refuses only the save with this number, counting from 1. */
  function failSave(wanted: number): void {
    const { store } = keeper;
    const write = store.write.bind(store);
    let count = 0;
    vi.spyOn(store, "write").mockImplementation((change) => {
      if (++count === wanted) pretend.fail("save");
      return write(change);
    });
  }

  const pinned = (key: string): Ask => ({ do: "pin", key, pinned: true });
  const reopened = (): Ask => ({
    do: "reopen",
    key: "birch",
    windowId: tabOf(ACME).windowId,
  });

  test.each<[string, number, (acme: string) => Ask]>([
    ["the undo of a pin", 1, pinned],
    ["the pinned tab", 2, pinned],
    ["who pinned it", 3, pinned],
    ["the undo of a reopen", 1, reopened],
    ["that a tab is being reopened", 2, reopened],
    ["the reopened tab", 3, reopened],
    ["a removal", 1, () => ({ do: "remove", key: "birch" })],
    ["Clear all", 1, () => ({ do: "clear" })],
  ])("of %s changes nothing, and it works the next time", async (_, wanted, message) => {
    await begin([CEDAR, { url: ACME, group: { title: "Trees" } }, DOGWOOD]);
    await put(birch, cedar);
    // Grouped when Layby first saw it, which marks it. A rollback must not do the same.
    await put({ ...(await openRecord(ACME)), movedByHand: false });
    const { key } = await openRecord(ACME);
    const before = await state();
    failSave(wanted);
    expect(await act(message(key))).toEqual(refused("not-saved"));
    expectLogged(1);
    expect(await savedUndo()).toBeNull();
    expect(pretend.tabs()).toEqual(before.tabs);
    await compare();
    // The group had only this tab, so Chrome makes it again with a new id.
    const after = await state();
    const regrouped = after.open.map((tab, place) =>
      tab.group ? { ...tab, group: before.open[place]!.group } : tab,
    );
    expect({ ...after, open: regrouped }).toStrictEqual(before);

    expect(await act(message(key))).toEqual(withUndo);
  });

  test.each([
    ["the earlier address", 1],
    ["that the tab is closing", 2],
  ])("of %s, when a reopened tab has moved, undoes nothing", async (_, wanted) => {
    await begin([ACME]);
    await put(birch);
    const result = await act(reopened());
    await pretend.person.navigate(tabOf(BIRCH).tabId, DOGWOOD);
    await compare();
    const [before, saved] = [await state(), await savedUndo()];
    failSave(wanted);
    const id = (result.ok && result.undo) || "";
    expect(await act({ do: "undo", id })).toEqual(refused("not-saved"));
    expectLogged(1);
    expect(await state()).toEqual(before);
    expect(await savedUndo()).toEqual(saved);
  });
});
