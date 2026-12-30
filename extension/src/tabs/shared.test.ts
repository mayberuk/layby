import { newShared, type Shared } from "@layby/shared";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { type Changed, onChanged } from "../chrome/changes";
import { loadSettings } from "../chrome/settings";
import { openStore } from "../chrome/store";
import { loadWatch, saveWatch } from "../chrome/watch";
import { localArea } from "../testing/local-area";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { createKeeper, type Keeper } from "./keeper";
import type { Undo } from "./saved-tab";
import { watchUndo } from "./offer";
import { saveArrived, saveShared } from "./shared";
import type { useSettings } from "./useSettings";

const NOON = Date.UTC(2026, 11, 29, 12);
const LATER = NOON + 5000;

const before: Shared = { ...newShared(), changedAt: 10, dormantAfter: null };
const next: Shared = { ...newShared(), changedAt: 20, linksJoinGroup: true };
const undoOfEdit: Undo = { id: "edit", madeAt: NOON, before: [], shared: before };
const undoOfPin: Undo = { id: "pin", madeAt: NOON, before: [] };
const watch = { awakeSince: 1, editedAt: 2, dueAt: 3 };

let pretend: PretendChrome;
let keeper: Keeper;

beforeEach(async () => {
  pretend = pretendChrome({ now: NOON });
  await loadSettings(NOON);
  await saveWatch(watch);
  keeper = await createKeeper();
});
afterEach(() => pretend.remove());

const save = (undo: Undo | null) => keeper.inTurn(() => saveShared(keeper, next, undo, LATER));
const savedUndo = async () => (await openStore()).undo();

test("saves the value as given, the undo, and when it was edited, and tells the pages", async () => {
  const heard: Changed[] = [];
  const stop = onChanged((changed) => heard.push(changed));
  await save(undoOfEdit);
  await pretend.settle();
  stop();
  expect(await loadSettings(0)).toEqual({ version: 1, installedAt: NOON, shared: next });
  expect(await loadWatch(0)).toEqual({ ...watch, editedAt: LATER });
  expect(await savedUndo()).toEqual(undoOfEdit);
  expect(heard).toContain("settings");
});

test("replacing shared settings with older defaults saves explicit resets", async () => {
  await keeper.inTurn(() =>
    saveShared(
      keeper,
      {
        ...before,
        closesUnused: false,
        closesDuplicates: false,
        otherLink: "home",
        snooze: { morning: 10, afternoon: 15, evening: 19, tonight: 21 },
      },
      null,
      NOON,
    ),
  );

  await save(null);

  expect((await loadSettings(0)).shared).toMatchObject({
    closesUnused: true,
    closesDuplicates: true,
    otherLink: null,
    snooze: { morning: 9, afternoon: 14, evening: 18, tonight: 20 },
  });
});

describe("a value that comes without an undo", () => {
  test("drops the undo of an earlier edit, which would bring back something older", async () => {
    await keeper.store.write({ undo: undoOfEdit });
    await save(null);
    expect((await loadSettings(0)).shared).toEqual(next);
    expect(await savedUndo()).toBeNull();
  });

  test("keeps the undo of anything else", async () => {
    await keeper.store.write({ undo: undoOfPin });
    await save(null);
    expect(await savedUndo()).toEqual(undoOfPin);
  });
});

describe("a save that fails", () => {
  test.each([
    ["the undo", () => pretend.fail("save")],
    ["when it was edited", () => pretend.fail("storage.set")],
    ["the settings", () => pretend.fail("storage.set", undefined, 1)],
  ])("of %s leaves the settings and the earlier undo as they were", async (_, break_) => {
    await keeper.store.write({ undo: undoOfPin });
    break_();
    // The kind of error a page hears as "not-saved".
    await expect(save(undoOfEdit)).rejects.toBeInstanceOf(DOMException);
    expect((await loadSettings(0)).shared).toEqual(newShared());
    expect(await savedUndo()).toEqual(undoOfPin);
  });

  test("keeps an edit's undo when it was being undone", async () => {
    await keeper.store.write({ undo: undoOfEdit });
    pretend.fail("storage.set", undefined, 1);
    await expect(save(null)).rejects.toBeInstanceOf(DOMException);
    expect(await savedUndo()).toEqual(undoOfEdit);
  });
});

test("stopping just before the settings are saved still gives tabs their wait", async () => {
  // The watch is saved first, so an edit can never be in force without it.
  pretend.stopAt("storage.set", "after");
  void save(undoOfEdit);
  await pretend.settle();
  expect((await loadSettings(0)).shared).toEqual(newShared());
  expect((await loadWatch(0)).editedAt).toBe(LATER);
});

describe("a value from another profile", () => {
  const arrive = () => keeper.inTurn(() => saveArrived(keeper, next, LATER));

  test("is never saved with the undo of an earlier edit still there, even after a stop", async () => {
    await keeper.store.write({ undo: undoOfEdit });
    // The watch is saved first, and then the settings.
    const realSet = localArea().set.bind(localArea());
    const set = vi.spyOn(localArea(), "set").mockImplementation(async (items: object) => {
      if ("settings" in items) pretend.stopAt("storage.set", "after");
      return realSet(items);
    });
    void arrive();
    await pretend.settle();
    set.mockRestore();
    expect((await loadSettings(0)).shared).toEqual(next);
    expect(await savedUndo()).toBeNull();
  });

  test("that can't be saved leaves the undo", async () => {
    await keeper.store.write({ undo: undoOfEdit });
    pretend.fail("storage.set", undefined, 1);
    await expect(arrive()).rejects.toBeInstanceOf(DOMException);
    expect((await loadSettings(0)).shared).toEqual(newShared());
    expect(await savedUndo()).toEqual(undoOfEdit);
  });

  test("ends the offer to undo an edit, and not one to undo anything else", async () => {
    const over = vi.fn();
    await keeper.store.write({ undo: undoOfPin });
    let leave = watchUndo("pin", over);
    await arrive();
    await pretend.settle();
    expect(over).not.toHaveBeenCalled();
    leave();

    await keeper.store.write({ undo: undoOfEdit });
    leave = watchUndo("edit", over);
    await pretend.settle();
    expect(over).not.toHaveBeenCalled();
    await arrive();
    await pretend.settle();
    expect(over).toHaveBeenCalled();
    leave();
  });
});

// React's part is played here, so that the hook runs without a page.
let mounted: { subscribe: (listener: () => void) => () => void; view: () => unknown };
vi.mock("react", () => ({
  useSyncExternalStore(subscribe: typeof mounted.subscribe, view: () => unknown) {
    mounted = { subscribe, view };
    return view();
  },
}));

describe("what a page sees of the settings", () => {
  let leave: () => void;

  async function open(): Promise<ReturnType<typeof useSettings>> {
    vi.resetModules();
    const page = await import("./useSettings");
    const first = page.useSettings();
    leave = mounted.subscribe(() => {});
    return first;
  }
  const seen = () => mounted.view() as ReturnType<typeof useSettings>;

  afterEach(() => leave());

  test("loads, then shows each edit as it's saved", async () => {
    expect(await open()).toEqual({ status: "loading" });
    await pretend.settle();
    const settings = { version: 1, installedAt: NOON, shared: newShared() };
    expect(seen()).toEqual({ status: "ready", settings, watch });
    // React needs the same object while nothing changes.
    expect(seen()).toBe(seen());

    await save(undoOfEdit);
    await pretend.settle();
    expect(seen()).toEqual({
      status: "ready",
      settings: { ...settings, shared: next },
      watch: { ...watch, editedAt: LATER },
    });
  });

  test("can be tried again when they can't be read", async () => {
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    // Times that can't be read are replaced, and that save fails.
    await saveWatch({ ...watch, dueAt: "soon" as unknown as null });
    pretend.fail("storage.set");
    await open();
    await pretend.settle();
    const view = seen();
    if (view.status !== "failed") throw new Error(`Expected a failure, not ${view.status}.`);
    view.retry();
    expect(seen()).toEqual({ status: "loading" });
    await pretend.settle();
    expect(seen()).toMatchObject({
      status: "ready",
      watch: { awakeSince: NOON, editedAt: NOON, dueAt: null },
    });
    expect(warned).toHaveBeenCalledTimes(1);
    warned.mockRestore();
  });
});
