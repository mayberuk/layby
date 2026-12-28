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
import { ask } from "../chrome/messages";
import { loadSettings, saveSettings } from "../chrome/settings";
import { openStore } from "../chrome/store";
import { liveTabs, onTabChange, placeTab } from "../chrome/tabs";
import { type PretendChrome, type PretendTab, pretendChrome } from "../testing/pretend-chrome";
import type { Ask } from "./messages";
import type { ClosedTab, OpenTab, SavedTab, SnoozedTab } from "./saved-tab";
import { startBackground } from "./start";
import { UNDO_LASTS, undoFor } from "./undo";

const NOON = Date.UTC(2026, 11, 29, 12);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const DOGWOOD = "https://dogwood.example/";
const MAIL = "https://mail.example/";
const TREES = { title: "Trees", color: "green" };

const done = { ok: true, undo: null };
const gone = { ok: false, problem: "gone" };

let pretend: PretendChrome;
let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  pretend = pretendChrome({ now: NOON });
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

const startAgain = () => pretend.start(startBackground);

async function begin(...windows: (PretendTab | string)[][]): Promise<void> {
  pretend = pretendChrome({
    now: NOON,
    windows: windows.map((tabs) =>
      tabs.map((tab) => (typeof tab === "string" ? { url: tab } : tab)),
    ),
  });
  await startAgain();
}

const away = {
  version: 1 as const,
  title: "Saved",
  windowId: 7,
  index: 4,
  pinned: true,
  group: { id: 5, title: "Trees", color: "green", collapsed: true },
  active: false,
  openedAt: NOON - 9 * HOUR,
  lastUsed: NOON - 8 * HOUR,
  kept: true,
  pinnedBy: "rule" as const,
  movedByHand: true,
  dormant: true,
  fromApp: true,
  askedForCopy: true,
  audible: false,
  joined: null,
  backAt: null,
};
const closedTab = (key: string, url: string, changes: Partial<ClosedTab> = {}): ClosedTab => ({
  ...away,
  key,
  url,
  state: "closed",
  closedAt: NOON - HOUR,
  why: { kind: "unused", ms: 7 * HOUR },
  ...changes,
});
const snoozedTab = (key: string, url: string): SnoozedTab => ({
  ...away,
  key,
  url,
  state: "snoozed",
  snoozedAt: NOON - HOUR,
  until: NOON + HOUR,
});

async function put(...tabs: SavedTab[]): Promise<void> {
  await (await openStore()).write({ put: tabs });
}

async function find(key: string): Promise<SavedTab | undefined> {
  return (await (await openStore()).get([key]))[0];
}

const closedList = async () => (await openStore()).closed();
const savedUndo = async () => (await openStore()).undo();

/** Every address with where it is, so that a tab in both lists or in neither shows up. */
async function listed(): Promise<string[]> {
  const store = await openStore();
  const [open, closed] = [await store.open(), await store.closed()];
  return [
    ...open.map((tab) => `${tab.url} open`),
    ...closed.map((tab) => `${tab.url} ${tab.why.kind}`),
  ].sort();
}

async function openRecord(url: string): Promise<OpenTab> {
  const [record, ...more] = (await (await openStore()).open()).filter((tab) => tab.url === url);
  if (!record || more.length > 0) throw new Error(`Expected one open record for ${url}.`);
  return record;
}

async function live(url: string) {
  const found = (await liveTabs()).find((tab) => tab.url === url);
  if (!found) throw new Error(`No tab shows ${url}.`);
  return found;
}

const idOf = async (url: string) => (await live(url)).tabId;
const windowOf = async (url: string) => (await live(url)).windowId;
const tabStrip = () => pretend.tabs().map(({ url, pinned, group }) => [url, pinned, group]);

/** Asks for something that can be undone, and gives the id to undo it with. */
async function act(message: Ask): Promise<string> {
  const answer = await ask(message);
  await pretend.settle();
  if (!answer.ok || answer.undo === null) throw new Error("Expected something to undo.");
  return answer.undo;
}

async function undo(id: string) {
  const answer = await ask({ do: "undo", id });
  await pretend.settle();
  return answer;
}

/** Saves the undo of an action that a later feature will offer. */
async function saveUndo(...before: SavedTab[]): Promise<string> {
  const saved = undoFor(before, NOON);
  await (await openStore()).write({ undo: saved });
  return saved.id;
}

test("an undo has the records, the time, and an id of its own", () => {
  const before = [closedTab("birch", BIRCH)];
  const [first, second] = [undoFor(before, NOON), undoFor(before, NOON)];
  expect(first).toEqual({ id: first.id, madeAt: NOON, before });
  expect(first.id).not.toBe(second.id);
});

describe("undoing a removal", () => {
  const birch = closedTab("birch", BIRCH, { closedAt: NOON - 3000 });
  const cedar = closedTab("cedar", CEDAR, { closedAt: NOON - 2000, why: { kind: "duplicate" } });
  const dogwood = closedTab("dogwood", DOGWOOD, {
    closedAt: NOON - 1000,
    why: { kind: "person" },
  });

  test.each<[string, Ask, ClosedTab[]]>([
    ["one tab", { do: "remove", key: "cedar" }, [dogwood, birch]],
    ["Clear all", { do: "clear" }, []],
  ])("of %s puts the records back as they were, in order", async (_, message, left) => {
    await begin([ACME]);
    await put(cedar, birch, dogwood);
    const id = await act(message);
    expect(await closedList()).toEqual(left);

    expect(await undo(id)).toEqual(done);
    expect(await closedList()).toEqual([dogwood, cedar, birch]);
    expect(await savedUndo()).toBeNull();
    expect(await undo(id)).toEqual(gone);
  });

  test("that can't be saved changes nothing, and can be tried again", async () => {
    await begin([ACME]);
    await put(birch, cedar);
    const id = await act({ do: "clear" });
    pretend.fail("save");
    expect(await undo(id)).toEqual({ ok: false, problem: "not-saved" });
    expectLogged(1);
    expect(await closedList()).toEqual([]);

    expect(await undo(id)).toEqual(done);
    expect(await closedList()).toEqual([cedar, birch]);
  });
});

describe("undoing a reopen", () => {
  const birch = closedTab("birch", BIRCH);
  const cedar = closedTab("cedar", CEDAR, { closedAt: NOON - 1000 });

  async function reopened(tab: SavedTab): Promise<string> {
    return act({ do: "reopen", key: tab.key, windowId: await windowOf(ACME) });
  }

  test("closes the tab and puts its record back as it was, in the same place", async () => {
    await begin([ACME]);
    await put(birch, cedar);
    const id = await reopened(birch);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${CEDAR} unused`]);

    await pretend.tick(MINUTE);
    expect(await undo(id)).toEqual(done);
    expect(tabStrip()).toEqual([[ACME, false, null]]);
    expect(await closedList()).toEqual([cedar, birch]);
    expect(await savedUndo()).toBeNull();
  });

  test("snoozes the tab again until the time it had", async () => {
    await begin([ACME]);
    await put(snoozedTab("birch", BIRCH));
    const id = await reopened(snoozedTab("birch", BIRCH));
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);

    expect(await undo(id)).toEqual(done);
    expect(tabStrip()).toEqual([[ACME, false, null]]);
    expect(await find("birch")).toEqual(snoozedTab("birch", BIRCH));
  });

  test("lists both addresses when the tab has moved to another", async () => {
    await begin([ACME]);
    await put(birch);
    const id = await reopened(birch);
    await pretend.person.navigate(await idOf(BIRCH), DOGWOOD);
    await pretend.tick(MINUTE);

    expect(await undo(id)).toEqual(done);
    expect(tabStrip()).toEqual([[ACME, false, null]]);
    const [moved, earlier, ...more] = await closedList();
    expect(more).toEqual([]);
    expect(moved).toMatchObject({
      url: DOGWOOD,
      why: { kind: "person" },
      closedAt: NOON + MINUTE,
    });
    expect(earlier).toEqual({ ...birch, key: earlier?.key });
    expect(earlier?.key).not.toBe(moved?.key);
  });

  test("lists both addresses when the person moved the tab and then closed it", async () => {
    await begin([ACME]);
    await put(birch);
    const id = await reopened(birch);
    await pretend.person.navigate(await idOf(BIRCH), DOGWOOD);
    await pretend.tick(MINUTE);
    await pretend.person.close(await idOf(DOGWOOD));

    expect(await undo(id)).toEqual(done);
    expect((await closedList()).map((tab) => tab.url)).toEqual([DOGWOOD, BIRCH]);
  });

  test("puts the old reason back when the person has closed the tab since", async () => {
    await begin([ACME]);
    await put(birch);
    const id = await reopened(birch);
    await pretend.person.close(await idOf(BIRCH));
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} person`]);

    expect(await undo(id)).toEqual(done);
    expect(await closedList()).toEqual([birch]);
  });

  test("never closes the last open tab", async () => {
    await begin([ACME]);
    await put(birch);
    const id = await reopened(birch);
    await pretend.person.close(await idOf(ACME));

    expect(await undo(id)).toEqual({ ok: false, problem: "failed" });
    expect(pretend.tabs().map((tab) => tab.url)).toEqual([BIRCH]);
    expect(await listed()).toEqual([`${ACME} person`, `${BIRCH} open`]);
    expect((await openRecord(BIRCH)).leaving).toBeNull();
  });

  test("closes a window's only tab while another window has one", async () => {
    await begin([ACME], [CEDAR]);
    await put(birch);
    const id = await act({ do: "reopen", key: "birch", windowId: await windowOf(CEDAR) });
    await pretend.person.close(await idOf(CEDAR));
    expect(await undo(id)).toEqual(done);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`, `${CEDAR} person`]);
  });

  test.each<[string, string, () => void, string, number]>([
    ["during a drag", BIRCH, () => pretend.drag(true), "dragging", 0],
    ["during a drag, at another address", DOGWOOD, () => pretend.drag(true), "dragging", 0],
    ["when it can't be saved", BIRCH, () => pretend.fail("save"), "not-saved", 1],
    ["when Chrome refuses", BIRCH, () => pretend.fail("tabs.remove"), "failed", 0],
  ])("%s leaves the tab open, and can be tried again", async (_, url, break_, problem, logs) => {
    await begin([ACME]);
    await put(birch);
    const id = await reopened(birch);
    if (url !== BIRCH) await pretend.person.navigate(await idOf(BIRCH), url);
    break_();
    expect(await undo(id)).toEqual({ ok: false, problem });
    expectLogged(logs);
    expect(await listed()).toEqual([`${ACME} open`, `${url} open`]);

    pretend.drag(false);
    expect(await undo(id)).toEqual(done);
    expect(tabStrip()).toEqual([[ACME, false, null]]);
  });

  describe("while the page asks, when the background code starts again before the answer", () => {
    async function restartWhileAsking(tab: SavedTab): Promise<number> {
      await begin([ACME]);
      await put(tab, cedar);
      const id = await reopened(tab);
      const tabId = await idOf(BIRCH);
      pretend.asksBeforeLeaving(tabId);
      expect(await undo(id)).toEqual(done);
      await pretend.tick(MINUTE);
      await startAgain();
      expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${CEDAR} unused`]);
      return tabId;
    }

    test("lists the tab with its old reason, in its old place", async () => {
      const tabId = await restartWhileAsking(birch);
      await startAgain();
      await pretend.answerLeaving(tabId, true);
      expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`, `${CEDAR} unused`]);
      expect(await closedList()).toMatchObject([
        { key: "cedar" },
        { key: "birch", why: birch.why, closedAt: birch.closedAt },
      ]);
    });

    test("snoozes the tab until the time it had", async () => {
      const tabId = await restartWhileAsking(snoozedTab("birch", BIRCH));
      await pretend.answerLeaving(tabId, true);
      expect(await find("birch")).toMatchObject({ state: "snoozed", until: NOON + HOUR });
      expect(await closedList()).toEqual([cedar]);
    });

    test("keeps the person's own reason when they stay, and close it later", async () => {
      const tabId = await restartWhileAsking(birch);
      await pretend.answerLeaving(tabId, false);
      await pretend.person.go(await idOf(ACME));
      await pretend.person.close(tabId);
      await pretend.answerLeaving(tabId, true);
      expect(await closedList()).toMatchObject([
        { key: "birch", why: { kind: "person" }, closedAt: NOON + MINUTE },
        { key: "cedar" },
      ]);
    });
  });

  test("keeps the person's own reason when they stay on the page and close it later", async () => {
    await begin([ACME]);
    await put(birch);
    const id = await reopened(birch);
    const tabId = await idOf(BIRCH);
    pretend.asksBeforeLeaving(tabId);
    expect(await undo(id)).toEqual(done);
    await pretend.answerLeaving(tabId, false);
    await pretend.person.go(await idOf(ACME));
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);

    await pretend.tick(MINUTE);
    await pretend.person.close(tabId);
    await pretend.answerLeaving(tabId, true);
    expect(await closedList()).toMatchObject([
      { key: "birch", why: { kind: "person" }, closedAt: NOON + MINUTE },
    ]);
  });
});

const forest: PretendTab[] = [
  { url: MAIL, pinned: true },
  { url: ACME, group: TREES },
  { url: BIRCH, group: TREES },
  { url: CEDAR, group: TREES },
  { url: DOGWOOD },
];
const strip = (birch: [boolean, string | null] = [false, "Trees"]) => [
  [MAIL, true, null],
  [ACME, false, "Trees"],
  [BIRCH, ...birch],
  [CEDAR, false, "Trees"],
  [DOGWOOD, false, null],
];

describe("undoing a pin", () => {
  test("puts the tab back in the middle of the same group, with its marks", async () => {
    await begin(forest);
    const marks = { kept: true, movedByHand: true, dormant: true };
    await put({ ...(await openRecord(BIRCH)), ...marks });
    const before = await openRecord(BIRCH);
    const id = await act({ do: "pin", key: before.key, pinned: true });
    expect(tabStrip().slice(0, 3)).toEqual([
      [MAIL, true, null],
      [BIRCH, true, null],
      [ACME, false, "Trees"],
    ]);
    await put({ ...(await openRecord(BIRCH)), kept: false, movedByHand: false, dormant: false });

    expect(await undo(id)).toEqual(done);
    expect(tabStrip()).toEqual(strip());
    expect(await openRecord(BIRCH)).toEqual(before);
    expect(before).toMatchObject({ ...marks, pinnedBy: null, index: 2 });
    expect((await live(BIRCH)).group?.id).toBe((await live(ACME)).group?.id);
    expect(await savedUndo()).toBeNull();
  });

  test("puts the tab back in its group when tabs before it have closed since", async () => {
    const [x, y] = ["https://x.example/", "https://y.example/"];
    const grouped = [ACME, BIRCH, CEDAR].map((url) => ({ url, group: TREES }));
    await begin([x, y, ...grouped, DOGWOOD, MAIL]);
    const { key } = await openRecord(BIRCH);
    const id = await act({ do: "pin", key, pinned: true });
    await pretend.person.close(await idOf(x));
    await pretend.person.close(await idOf(y));

    expect(await undo(id)).toEqual(done);
    expect((await live(BIRCH)).group?.id).toBe((await live(CEDAR)).group?.id);
  });

  test("keeps who pinned it when the marks can't be saved", async () => {
    await begin(forest);
    const { key } = await openRecord(BIRCH);
    const id = await act({ do: "pin", key, pinned: true });
    pretend.fail("save", undefined, 1);
    expect(await undo(id)).toEqual({ ok: false, problem: "not-saved" });
    expectLogged(1);
    expect(await openRecord(BIRCH)).toMatchObject({ pinned: true, pinnedBy: "person" });
  });

  test("pins a tab again, and says a rule had pinned it", async () => {
    await begin(forest);
    await put({ ...(await openRecord(MAIL)), pinnedBy: "rule" });
    const { key } = await openRecord(MAIL);
    const id = await act({ do: "pin", key, pinned: false });
    expect(await openRecord(MAIL)).toMatchObject({ pinned: false, pinnedBy: null });

    expect(await undo(id)).toEqual(done);
    expect(tabStrip()).toEqual(strip());
    expect(await openRecord(MAIL)).toMatchObject({ pinned: true, pinnedBy: "rule" });
  });

  test.each([
    ["hadn’t moved it before", null],
    ["had grouped it before too", "Trees"],
  ])("leaves the tab in a group the person has put it in since, when they %s", async (_, first) => {
    await begin([ACME, BIRCH, CEDAR]);
    if (first) await pretend.person.group([await idOf(BIRCH)], first);
    const { key } = await openRecord(BIRCH);
    const id = await act({ do: "pin", key, pinned: true });
    await pretend.person.pin(await idOf(BIRCH), false);
    await pretend.person.group([await idOf(BIRCH), await idOf(CEDAR)], "Mine");
    const before = tabStrip();
    expect(before).toContainEqual([BIRCH, false, "Mine"]);

    expect(await undo(id)).toEqual({ ok: false, problem: "moved" });
    expect(tabStrip()).toEqual(before);
    expect(await openRecord(BIRCH)).toMatchObject({ movedByHand: true, moving: false });
  });

  test("makes its group again when it was the only tab in it", async () => {
    await begin([ACME, { url: BIRCH, group: TREES }, CEDAR]);
    const { key } = await openRecord(BIRCH);
    const id = await act({ do: "pin", key, pinned: true });
    expect(tabStrip()).toEqual([
      [BIRCH, true, null],
      [ACME, false, null],
      [CEDAR, false, null],
    ]);
    expect(await undo(id)).toEqual(done);
    expect(tabStrip()).toEqual([
      [ACME, false, null],
      [BIRCH, false, "Trees"],
      [CEDAR, false, null],
    ]);
    expect((await live(BIRCH)).group).toMatchObject({ ...TREES, collapsed: false });
  });

  test("takes the tab back to its earlier window", async () => {
    await begin([ACME, BIRCH, CEDAR], [MAIL]);
    const { key, windowId } = await openRecord(BIRCH);
    const id = await act({ do: "pin", key, pinned: true });
    const elsewhere = { windowId: await windowOf(MAIL), index: 0, pinned: false, group: null };
    await placeTab(await idOf(BIRCH), elsewhere);
    await pretend.settle();
    expect((await openRecord(BIRCH)).windowId).toBe(elsewhere.windowId);

    expect(await undo(id)).toEqual(done);
    expect(await live(BIRCH)).toMatchObject({ windowId, index: 1, pinned: false });
  });

  test("isn't taken for a move by the person, even when it fails or the code stops", async () => {
    await begin([ACME, BIRCH, CEDAR]);
    const { key } = await openRecord(BIRCH);
    const id = await act({ do: "pin", key, pinned: true });
    pretend.fail("tabs.move");
    expect(await undo(id)).toEqual({ ok: false, problem: "failed" });
    expectLogged(1);
    expect(await openRecord(BIRCH)).toMatchObject({ pinned: true, movedByHand: false });

    pretend.stopAt("tabs.move", "before");
    await ask({ do: "undo", id });
    await startAgain();
    expect(await openRecord(BIRCH)).toMatchObject({ pinned: false, movedByHand: false });

    expect(await undo(id)).toEqual(done);
    expect(await openRecord(BIRCH)).toMatchObject({ index: 1, movedByHand: false });
  });

  test("leaves the tab in its new window when the old one has gone", async () => {
    await begin([MAIL], [CEDAR, ACME]);
    const [mail, acme] = [await openRecord(MAIL), await openRecord(ACME)];
    const id = await saveUndo({ ...acme, windowId: 7, index: 0, kept: true });
    expect(await undo(id)).toEqual(done);
    expect(await openRecord(ACME)).toEqual({ ...acme, kept: true });
    expect(acme.index).toBe(1);
    expect(await openRecord(MAIL)).toEqual(mail);
  });

  test.each<[string, () => void, string, number]>([
    ["during a drag", () => pretend.drag(true), "dragging", 0],
    ["when Chrome refuses the move", () => pretend.fail("tabs.move"), "failed", 1],
    ["when it can't be saved", () => pretend.fail("save"), "not-saved", 1],
  ])("%s leaves it pinned, and can be tried again", async (_, break_, problem, logs) => {
    await begin(forest);
    const { key } = await openRecord(BIRCH);
    const id = await act({ do: "pin", key, pinned: true });
    const pinned = tabStrip();
    break_();
    expect(await undo(id)).toEqual({ ok: false, problem });
    expectLogged(logs);
    expect(tabStrip()).toEqual(pinned);

    pretend.drag(false);
    expect(await undo(id)).toEqual(done);
    expect(tabStrip()).toEqual(strip());
  });

  test.each<[string, () => void, string, number]>([
    ["a drag", () => pretend.drag(true), "dragging", 0],
    ["a move Chrome refuses", () => pretend.fail("tabs.move"), "failed", 1],
  ])("stopped by %s leaves the person's next move theirs", async (_, break_, problem, logs) => {
    await begin([ACME, BIRCH, CEDAR]);
    const { key } = await openRecord(BIRCH);
    const id = await act({ do: "pin", key, pinned: true });
    break_();
    expect(await undo(id)).toEqual({ ok: false, problem });
    expectLogged(logs);
    expect(await openRecord(BIRCH)).toMatchObject({ pinned: true, movedByHand: false });

    pretend.drag(false);
    await pretend.person.pin(await idOf(BIRCH), false);
    expect(await openRecord(BIRCH)).toMatchObject({ pinned: false, movedByHand: true });
  });

  test("has nothing to undo when the tab's record is gone", async () => {
    await begin([ACME, "chrome://newtab/"]);
    const { key } = await openRecord("chrome://newtab/");
    const id = await act({ do: "pin", key, pinned: true });
    await pretend.person.close(await idOf("chrome://newtab/"));
    expect(await undo(id)).toEqual(gone);
  });
});

describe("undoing an edit", () => {
  const joining: Edit = { type: "links-join", on: true };
  const started = { version: 1, installedAt: NOON, shared: newShared() };

  test("puts the earlier value back with a later time, and leaves the install date", async () => {
    await begin([ACME]);
    const id = await act({ do: "edit", edit: joining });
    // The rest of the settings may have changed since.
    const settings = await loadSettings(0);
    await saveSettings({ ...settings, installedAt: NOON - HOUR });
    await pretend.tick(MINUTE);

    expect(await undo(id)).toEqual(done);
    expect(await loadSettings(0)).toEqual({
      version: 1,
      profileId: expect.any(String),
      installedAt: NOON - HOUR,
      shared: { ...newShared(), changedAt: NOON + MINUTE },
    });
    expect(await savedUndo()).toBeNull();
    expect(await undo(id)).toEqual(gone);
  });

  test("wins over a value from a computer whose clock runs ahead", async () => {
    await begin([ACME]);
    await saveSettings({
      version: 1,
      installedAt: NOON,
      shared: { ...newShared(), changedAt: NOON + HOUR },
    });
    const id = await act({ do: "edit", edit: joining });
    expect((await loadSettings(0)).shared.changedAt).toBe(NOON + HOUR + 1);
    expect(await undo(id)).toEqual(done);
    expect(await loadSettings(0)).toEqual({
      ...started,
      shared: { ...newShared(), changedAt: NOON + HOUR + 2 },
    });
  });

  test("that can't be saved keeps the edit, and can be tried again", async () => {
    await begin([ACME]);
    const id = await act({ do: "edit", edit: joining });
    const edited = await loadSettings(0);
    pretend.fail("storage.set", undefined, 1);
    expect(await undo(id)).toEqual({ ok: false, problem: "not-saved" });
    expectLogged(1);
    expect(await loadSettings(0)).toEqual(edited);
    expect(await undo(id)).toEqual(done);
    expect((await loadSettings(0)).shared.linksJoinGroup).toBe(false);
  });
});

describe("undoing a close", () => {
  const marks = { kept: true, movedByHand: true, dormant: true, pinnedBy: null };

  async function closeBirch(): Promise<OpenTab> {
    await put({ ...(await openRecord(BIRCH)), ...marks });
    const before = await openRecord(BIRCH);
    await pretend.person.close(before.tabId);
    return before;
  }

  test("opens the tab in its old window, place and group, with its marks", async () => {
    await begin([ACME], [MAIL, ...forest.slice(1)]);
    const before = await closeBirch();
    const id = await saveUndo(before);
    await pretend.tick(MINUTE);
    expect(await undo(id)).toEqual(done);

    expect(await openRecord(BIRCH)).toEqual({
      ...before,
      tabId: await idOf(BIRCH),
      lastUsed: NOON + MINUTE,
    });
    expect(before).toMatchObject({ ...marks, index: 2, group: { title: "Trees" } });
    expect((await live(BIRCH)).group?.id).toBe((await live(CEDAR)).group?.id);
    expect(await closedList()).toEqual([]);
    expect(await savedUndo()).toBeNull();
  });

  test("that stops once the tab is open lists it once, as open", async () => {
    await begin([ACME, BIRCH, CEDAR]);
    const before = await closeBirch();
    const id = await saveUndo(before);
    pretend.stopAt("tabs.create", "after");
    await ask({ do: "undo", id });
    await startAgain();

    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${CEDAR} open`]);
    expect(await openRecord(BIRCH)).toMatchObject({ key: before.key, ...marks });
  });

  test("that stops before the tab is open keeps why and when it closed", async () => {
    await begin([ACME, BIRCH]);
    const before = await closeBirch();
    const entry = closedTab(before.key, BIRCH);
    await put(entry);
    const id = await saveUndo(before);
    pretend.stopAt("tabs.create", "before");
    await ask({ do: "undo", id });
    await startAgain();

    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
    expect(await find(before.key)).toMatchObject({ why: entry.why, closedAt: entry.closedAt });
  });

  test("opens a snoozed tab again in its place", async () => {
    await begin(forest);
    const before = await closeBirch();
    await put(snoozedTab(before.key, BIRCH));
    expect(await undo(await saveUndo(before))).toEqual(done);
    expect(tabStrip()).toEqual(strip());
    expect(await openRecord(BIRCH)).toMatchObject({ key: before.key, ...marks });
  });

  test("pins the tab again, and says who had pinned it", async () => {
    await begin([MAIL, ACME]);
    const { key } = await openRecord(MAIL);
    await act({ do: "pin", key, pinned: true });
    const before = await openRecord(MAIL);
    await pretend.person.close(before.tabId);
    expect(await undo(await saveUndo(before))).toEqual(done);
    expect(tabStrip()).toEqual([
      [MAIL, true, null],
      [ACME, false, null],
    ]);
    expect(await openRecord(MAIL)).toMatchObject({ key, pinned: true, pinnedBy: "person" });
  });

  test("makes the group again when it has gone", async () => {
    await begin([ACME, { url: BIRCH, group: TREES }, CEDAR]);
    const before = await closeBirch();
    expect(await undo(await saveUndo(before))).toEqual(done);
    const { index, group } = await live(BIRCH);
    expect(index).toBe(1);
    expect(group).toMatchObject({ title: "Trees", color: "green", collapsed: false });
  });

  test("opens at the end of the current window when the old one has gone", async () => {
    await begin([ACME, CEDAR], [{ url: BIRCH, group: TREES }]);
    const before = await closeBirch();
    expect(pretend.tabs().map((tab) => tab.url)).toEqual([ACME, CEDAR]);
    expect(await undo(await saveUndo(before))).toEqual(done);

    expect(tabStrip()).toEqual([
      [ACME, false, null],
      [CEDAR, false, null],
      [BIRCH, false, "Trees"],
    ]);
    expect(await windowOf(BIRCH)).toBe(await windowOf(ACME));
    expect(await openRecord(BIRCH)).toMatchObject({ key: before.key, index: 2, ...marks });
  });
});

describe("stopping while a tab is reopened", () => {
  test.each([
    ["after saving the undo", "save", "after", "unused"],
    ["before opening", "tabs.create", "before", "unused"],
    ["between opening and saving", "tabs.create", "after", "open"],
  ] as const)("%s lists it once", async (_, call, when, where) => {
    await begin([ACME]);
    await put(closedTab("birch", BIRCH));
    const windowId = await windowOf(ACME);
    pretend.stopAt(call, when);
    expect(await ask({ do: "reopen", key: "birch", windowId })).toEqual({
      ok: false,
      problem: "failed",
    });
    await startAgain();

    const isOpen = where === "open";
    expect(tabStrip().map(([url]) => url)).toEqual(isOpen ? [ACME, BIRCH] : [ACME]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} ${where}`]);
    const record = await find("birch");
    expect(record?.state).toBe(isOpen ? "open" : "closed");
    expect(record).not.toHaveProperty("reopening");
  });

  test("before the open tab is saved lists it once", async () => {
    await begin([ACME]);
    await put(closedTab("birch", BIRCH));
    const windowId = await windowOf(ACME);
    onTabChange(() => pretend.stopAt("save", "before"));
    await ask({ do: "reopen", key: "birch", windowId });
    await startAgain();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    expect(await openRecord(BIRCH)).toMatchObject({ key: "birch", kept: false, lastUsed: NOON });
  });

  test("after the open tab is saved keeps it open once, where Chrome has it", async () => {
    await begin([ACME]);
    await put(closedTab("birch", BIRCH));
    const windowId = await windowOf(ACME);
    onTabChange(() => pretend.stopAt("save", "after"));
    await ask({ do: "reopen", key: "birch", windowId });
    await pretend.settle();
    const committed = await find("birch");
    expect(committed).toMatchObject({ state: "open", tabId: await idOf(BIRCH) });
    // The place it had when it closed, which only the comparison that never came puts right.
    expect(committed?.index).toBe(4);

    await startAgain();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    expect(await openRecord(BIRCH)).toMatchObject({
      key: "birch",
      tabId: await idOf(BIRCH),
      windowId,
      index: 1,
      pinned: false,
      group: null,
      kept: false,
    });
  });

  test.each([
    ["before", [`${ACME} open`, `${BIRCH} open`, `${BIRCH} unused`]],
    ["after", [`${ACME} open`, `${BIRCH} open`, `${BIRCH} open`]],
  ] as const)(
    "%s opening, when the background code starts again, leaves another tab with that address alone",
    async (when, expected) => {
      await begin([ACME]);
      await put(closedTab("birch", BIRCH));
      const windowId = await windowOf(ACME);
      pretend.stopAt("tabs.create", when);
      // The person opens it as Layby is asked, so Layby hears of it only once it has stopped.
      const asked = ask({ do: "reopen", key: "birch", windowId });
      const other = await pretend.person.open(BIRCH);
      await asked;
      await startAgain();
      expect(await listed()).toEqual(expected);
      const open = await (await openStore()).open();
      expect(open.find((tab) => tab.tabId === other)?.key).not.toBe("birch");
      expect((await find("birch"))?.state).toBe(when === "before" ? "closed" : "open");
    },
  );
});

describe("forgetting", () => {
  const birch = closedTab("birch", BIRCH);

  async function cleared(): Promise<string> {
    await begin([ACME]);
    await put(birch);
    return act({ do: "clear" });
  }

  test("an undo works until just before ten minutes", async () => {
    const id = await cleared();
    await pretend.tick(10 * MINUTE - 1);
    expect(await undo(id)).toEqual(done);
    expect(await closedList()).toEqual([birch]);
  });

  test("the undo is deleted at ten minutes", async () => {
    expect(UNDO_LASTS).toBe(10 * MINUTE);
    const id = await cleared();
    await pretend.tick(10 * MINUTE - 1);
    expect(await savedUndo()).not.toBeNull();
    await pretend.tick(1);
    expect(await savedUndo()).toBeNull();
    expect(await undo(id)).toEqual(gone);
    expect(await closedList()).toEqual([]);
  });

  test("an undo of ten minutes is refused though its timer was never set", async () => {
    await begin([ACME]);
    await put(birch);
    pretend.fail("alarms.create");
    const id = await act({ do: "clear" });
    expectLogged(1);
    await pretend.tick(10 * MINUTE);
    expect(await savedUndo()).not.toBeNull();
    expect(await undo(id)).toEqual(gone);
    expect(await closedList()).toEqual([]);
    expect(await savedUndo()).toBeNull();
  });

  test.each<[string, () => Promise<Ask>, [string, boolean, null][]]>([
    [
      "a pin",
      async () => ({ do: "pin", key: (await openRecord(CEDAR)).key, pinned: true }),
      [
        [CEDAR, true, null],
        [ACME, false, null],
      ],
    ],
    [
      "a reopen",
      async () => ({ do: "reopen", key: "birch", windowId: await windowOf(ACME) }),
      [
        [ACME, false, null],
        [CEDAR, false, null],
        [BIRCH, false, null],
      ],
    ],
  ])("%s can't be undone after ten minutes, and stays", async (_, message, expected) => {
    await begin([ACME, CEDAR]);
    await put(birch);
    const id = await act(await message());
    await pretend.tick(10 * MINUTE - 1);
    expect((await savedUndo())?.id).toBe(id);
    await pretend.tick(1);
    expect(await savedUndo()).toBeNull();
    expect(await undo(id)).toEqual(gone);
    expect(tabStrip()).toEqual(expected);
  });

  test("starting again sets a timer that was lost", async () => {
    await begin([ACME]);
    await put(birch);
    pretend.stopAt("alarms.create", "before");
    await ask({ do: "clear" });
    await pretend.settle();
    await pretend.tick(MINUTE);
    await startAgain();
    expect(await savedUndo()).not.toBeNull();
    await pretend.tick(9 * MINUTE - 1);
    expect(await savedUndo()).not.toBeNull();
    await pretend.tick(1);
    expect(await savedUndo()).toBeNull();
  });

  test("starting again after ten minutes forgets it at once", async () => {
    await begin([ACME]);
    await put(birch);
    pretend.stopAt("alarms.create", "before");
    await ask({ do: "clear" });
    await pretend.settle();
    await pretend.tick(10 * MINUTE);
    await startAgain();
    expect(await savedUndo()).toBeNull();
  });

  test("a newer action replaces the undo and gets ten minutes of its own", async () => {
    const first = await cleared();
    await put(closedTab("cedar", CEDAR));
    await pretend.tick(6 * MINUTE);
    const second = await act({ do: "remove", key: "cedar" });
    expect(await undo(first)).toEqual(gone);
    await pretend.tick(6 * MINUTE);
    expect(await undo(second)).toEqual(done);
    expect(await closedList()).toEqual([closedTab("cedar", CEDAR)]);
  });
});
