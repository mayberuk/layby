import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type MockInstance,
  test,
  vi,
} from "vite-plus/test";
import { newShared } from "@layby/shared";
import { ask } from "../chrome/messages";
import { loadSettings, saveSettings } from "../chrome/settings";
import { openStore } from "../chrome/store";
import { type PretendChrome, type PretendTab, pretendChrome } from "../testing/pretend-chrome";
import { createKeeper } from "./keeper";
import type { Ask } from "./messages";
import type { ClosedTab, Leaving, OpenTab } from "./saved-tab";
import { startBackground } from "./start";

const NOON = Date.UTC(2026, 11, 29, 12);
const HOUR = 60 * 60_000;
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const MAIL = "https://mail.example/";
const NEW_TAB = "chrome://newtab/";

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

/** Says that this many failures were expected, and logged. */
function expectLogged(times: number): void {
  expect(logged).toHaveBeenCalledTimes(times);
  logged.mockClear();
}

async function begin(...windows: (PretendTab | string)[][]): Promise<void> {
  pretend = pretendChrome({
    now: NOON,
    windows: windows.map((tabs) =>
      tabs.map((tab) => (typeof tab === "string" ? { url: tab } : tab)),
    ),
  });
  await pretend.start(startBackground);
}

const startAgain = () => pretend.start(startBackground);

function idOf(url: string): number {
  const found = pretend.tabs().find((tab) => tab.url === url);
  if (!found) throw new Error(`No tab shows ${url}.`);
  return found.tabId;
}

const windowOf = (url: string) =>
  pretend.tabs().find((tab) => tab.tabId === idOf(url))?.windowId ?? 0;

/** Read afresh each time, as a page would. Stopping the background code closes what was open. */
async function records(): Promise<{ open: OpenTab[]; closed: ClosedTab[] }> {
  const store = await openStore();
  return { open: await store.open(), closed: await store.closed() };
}

/** Every address with where it is, so that a tab in both lists or in neither shows up. */
async function listed(): Promise<string[]> {
  const { open, closed } = await records();
  return [
    ...open.map((tab) => `${tab.url} open`),
    ...closed.map((tab) => `${tab.url} ${tab.why.kind}`),
  ].sort();
}

async function openRecord(url: string): Promise<OpenTab> {
  const { open } = await records();
  const [record, ...more] = open.filter((tab) => tab.url === url);
  if (!record || more.length > 0) throw new Error(`Expected one open record for ${url}.`);
  return record;
}

describe("the first run", () => {
  test("records every open tab, and when Layby was installed", async () => {
    await begin(
      [
        { url: MAIL, title: "Mail", pinned: true, lastAccessed: NOON - 3000 },
        { url: ACME, title: "Acme", active: true, lastAccessed: NOON - 1000 },
      ],
      [{ url: BIRCH, title: "Birch", group: { title: "Trees" }, lastAccessed: NOON - 2000 }],
    );

    const { open, closed } = await records();
    expect(closed).toEqual([]);
    const seen = open.map(({ url, title, tabId, windowId, index, pinned, active, group }) => ({
      url,
      title,
      tabId,
      windowId,
      index,
      pinned,
      active,
      group: group?.title ?? null,
    }));
    expect(seen.sort((a, b) => a.url.localeCompare(b.url))).toEqual(
      [
        { url: ACME, title: "Acme", index: 1, pinned: false, active: true, group: null },
        { url: BIRCH, title: "Birch", index: 0, pinned: false, active: true, group: "Trees" },
        { url: MAIL, title: "Mail", index: 0, pinned: true, active: false, group: null },
      ].map((tab) => ({ ...tab, tabId: idOf(tab.url), windowId: windowOf(tab.url) })),
    );
    expect(new Map(open.map((tab) => [tab.url, [tab.openedAt, tab.lastUsed]]))).toEqual(
      new Map([
        [MAIL, [NOON, NOON]],
        [ACME, [NOON, NOON]],
        [BIRCH, [NOON, NOON]],
      ]),
    );
    expect(new Set(open.map((tab) => tab.key)).size).toBe(3);
    expect(await loadSettings(NOON + HOUR)).toEqual({
      version: 1,
      installedAt: NOON,
      profileId: expect.any(String),
      shared: newShared(),
    });
  });

  test("settings that can't be saved don't stop the recording", async () => {
    pretend = pretendChrome({ now: NOON, windows: [[{ url: ACME }]] });
    pretend.fail("storage.set");
    await startAgain();
    expectLogged(1);
    expect(await listed()).toEqual([`${ACME} open`]);
  });

  test("a database that won't open is tried again at the next event", async () => {
    pretend = pretendChrome({ now: NOON, windows: [[{ url: ACME }]] });
    pretend.fail("database.open");
    await startAgain();
    expectLogged(1);

    await pretend.person.open(BIRCH);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
  });
});

describe("what the person closes", () => {
  test("a tab is listed once, with everything known about it", async () => {
    await begin([ACME, { url: BIRCH, title: "Birch" }]);
    const record = await openRecord(BIRCH);
    const { state: _, tabId: _id, leaving: _l, moving: _m, notBefore: _n, ...known } = record;
    await pretend.tick(HOUR);
    await pretend.person.close(idOf(BIRCH));

    const { open, closed } = await records();
    expect(open.map((tab) => tab.url)).toEqual([ACME]);
    expect(closed).toEqual([
      { ...known, state: "closed", closedAt: NOON + HOUR, why: { kind: "person" } },
    ]);
    expect(known).toMatchObject({ url: BIRCH, title: "Birch" });
  });

  test("a window's tabs are each listed once, but not its empty one", async () => {
    await begin([ACME], [BIRCH, { url: CEDAR, pinned: true }, NEW_TAB]);
    await pretend.person.closeWindow(windowOf(BIRCH));
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} person`, `${CEDAR} person`]);
  });

  test("closing a window compares once, and once more for what came meanwhile", async () => {
    await begin([ACME], [BIRCH, CEDAR, MAIL]);
    for (let count = 0; count < 10; count++) pretend.fail("tabs.query");
    await pretend.person.closeWindow(windowOf(BIRCH));
    expectLogged(2);
  });

  test("a tab closed while the background code is stopped is listed once", async () => {
    await begin([ACME, BIRCH]);
    pretend.stop();
    await pretend.person.close(idOf(BIRCH));
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);

    await startAgain();
    await pretend.person.open(CEDAR);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} person`, `${CEDAR} open`]);
  });

  test.each([
    ["before", `${BIRCH} open`],
    ["after", `${BIRCH} person`],
  ] as const)("stopping %s the save still lists the tab once", async (when, meanwhile) => {
    await begin([ACME, BIRCH]);
    pretend.stopAt("save", when);
    await pretend.person.close(idOf(BIRCH));
    expect(await listed()).toEqual([`${ACME} open`, meanwhile]);

    await startAgain();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} person`]);
  });

  test("a tab closed after the very first save is by hand, though the code stopped there", async () => {
    pretend = pretendChrome({ now: NOON, windows: [[{ url: ACME }, { url: BIRCH }]] });
    pretend.stopAt("save", "after");
    await startAgain();
    await pretend.person.close(idOf(BIRCH));
    await startAgain();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} person`]);
  });

  test("a failed save keeps the old records, and the next event lists the tab", async () => {
    await begin([ACME, BIRCH]);
    const before = await records();
    pretend.fail("save");
    await pretend.person.close(idOf(BIRCH));
    expectLogged(1);
    expect(await records()).toEqual(before);

    await pretend.person.open(CEDAR);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} person`, `${CEDAR} open`]);
  });

  test("nothing changes while Chrome refuses to answer", async () => {
    await begin([ACME, BIRCH]);
    const before = await records();
    pretend.fail("tabs.query");
    await pretend.person.close(idOf(BIRCH));
    expectLogged(1);
    expect(await records()).toEqual(before);

    await pretend.person.open(CEDAR);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} person`, `${CEDAR} open`]);
  });
});

test("a tab playing sound counts as used until it stops", async () => {
  await begin([ACME, BIRCH]);
  const id = idOf(BIRCH);
  await pretend.tick(HOUR);
  await pretend.person.sound(id, true);
  expect(await openRecord(BIRCH)).toMatchObject({ audible: true, lastUsed: NOON + HOUR });

  await pretend.tick(2 * HOUR);
  await pretend.person.sound(id, false);
  expect(await openRecord(BIRCH)).toMatchObject({ audible: false, lastUsed: NOON + 3 * HOUR });
});

describe("closing the last window", () => {
  test("changes nothing until another opens, then lists its tabs", async () => {
    await begin([ACME, BIRCH]);
    const before = await records();
    await pretend.person.closeWindow(windowOf(ACME));
    expect(await records()).toEqual(before);

    await pretend.person.openWindow([CEDAR]);
    expect(await listed()).toEqual([`${ACME} person`, `${BIRCH} person`, `${CEDAR} open`]);
  });

  test("is still by hand when the background code stops before another opens", async () => {
    await begin([ACME]);
    await pretend.person.closeWindow(windowOf(ACME));
    pretend.stop();
    await startAgain();
    await pretend.person.openWindow([BIRCH]);
    expect(await listed()).toEqual([`${ACME} person`, `${BIRCH} open`]);
  });

  test("lists nothing when Chrome brings the window back", async () => {
    await begin([ACME, BIRCH]);
    const keys = (await records()).open.map((tab) => tab.key).sort();
    await pretend.person.closeWindow(windowOf(ACME));
    await pretend.person.reopenLast();

    const { open, closed } = await records();
    expect(open.map((tab) => tab.key).sort()).toEqual(keys);
    expect(closed).toEqual([]);
  });

  test("lists its tabs once Chrome has started again", async () => {
    await begin([ACME, BIRCH]);
    await pretend.person.closeWindow(windowOf(ACME));
    pretend.quit();
    await pretend.restart({ restore: false });
    await startAgain();
    expect(await listed()).toEqual([`${NEW_TAB} open`, `${ACME} quit`, `${BIRCH} quit`]);
  });
});

describe("bringing a tab back with Chrome's own command", () => {
  test("takes the same record off the closed list, and it was used now", async () => {
    await begin([ACME, BIRCH]);
    const { key, openedAt } = await openRecord(BIRCH);
    await pretend.person.close(idOf(BIRCH));
    await pretend.tick(HOUR);
    await pretend.person.reopenLast();

    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    expect(await openRecord(BIRCH)).toMatchObject({
      key,
      openedAt,
      tabId: idOf(BIRCH),
      lastUsed: NOON + HOUR,
    });
  });

  test("takes the latest of two with the same address", async () => {
    await begin([ACME, BIRCH, BIRCH]);
    const latest = pretend.tabs().filter((tab) => tab.url === BIRCH)[1]!.tabId;
    const { open } = await records();
    const latestKey = open.find((tab) => tab.tabId === latest)?.key;
    await pretend.person.close(idOf(BIRCH));
    await pretend.tick(HOUR);
    await pretend.person.close(latest);
    await pretend.person.reopenLast();

    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${BIRCH} person`]);
    expect((await openRecord(BIRCH)).key).toBe(latestKey);
  });

  test("still works when the first save fails", async () => {
    await begin([ACME, BIRCH]);
    const { key } = await openRecord(BIRCH);
    await pretend.person.close(idOf(BIRCH));
    pretend.fail("save");
    await pretend.person.reopenLast();
    expectLogged(1);

    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    expect((await openRecord(BIRCH)).key).toBe(key);
  });

  test("opening the same address by hand leaves the closed tab listed", async () => {
    await begin([ACME, BIRCH]);
    await pretend.person.close(idOf(BIRCH));
    await pretend.person.open(BIRCH);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${BIRCH} person`]);
  });
});

test("leaving a tab after two hours saves the moment of leaving", async () => {
  await begin([
    { url: ACME, active: true, lastAccessed: NOON },
    { url: BIRCH, lastAccessed: NOON - HOUR },
  ]);
  await pretend.tick(2 * HOUR);
  expect((await openRecord(ACME)).lastUsed).toBe(NOON);

  await pretend.person.go(idOf(BIRCH));
  await pretend.tick(HOUR);
  expect((await openRecord(ACME)).lastUsed).toBe(NOON + 2 * HOUR);
  expect((await openRecord(BIRCH)).lastUsed).toBe(NOON + 2 * HOUR);
});

describe("quitting Chrome", () => {
  const windows: PretendTab[][] = [
    [
      { url: MAIL, pinned: true, lastAccessed: NOON - 4000 },
      { url: ACME, active: true, lastAccessed: NOON - 1000 },
      { url: BIRCH, group: { title: "Trees" }, lastAccessed: NOON - 9000 },
    ],
    [{ url: CEDAR, lastAccessed: NOON - 2000 }],
  ];

  async function quit(): Promise<void> {
    await pretend.tick(HOUR);
    const before = await records();
    pretend.quit();
    await pretend.settle();
    expect(logged).toHaveBeenCalled();
    logged.mockClear();
    expect(await records()).toEqual(before);
  }

  test("and restoring lists nothing, and keeps when each tab was last used", async () => {
    await begin(...windows);
    const keys = new Map((await records()).open.map((tab) => [tab.url, tab.key]));
    await quit();
    await pretend.restart({ restore: true });
    await startAgain();

    const { open, closed } = await records();
    expect(closed).toEqual([]);
    expect(new Map(open.map((tab) => [tab.url, tab.lastUsed]))).toEqual(
      new Map([
        [MAIL, NOON],
        [ACME, NOON],
        [BIRCH, NOON],
        [CEDAR, NOON],
      ]),
    );
    expect(new Map(open.map((tab) => [tab.url, tab.key]))).toEqual(keys);
    expect(new Map(open.map((tab) => [tab.url, tab.tabId]))).toEqual(
      new Map(pretend.tabs().map((tab) => [tab.url, tab.tabId])),
    );
  });

  const notRestored = [
    `${ACME} quit`,
    `${BIRCH} quit`,
    `${CEDAR} quit`,
    `${MAIL} open`,
    `${NEW_TAB} open`,
  ].sort();

  test("without restoring lists each tab once, and the pinned one is open", async () => {
    await begin(...windows);
    await quit();
    await pretend.restart({ restore: false });
    await startAgain();
    expect(await listed()).toEqual(notRestored);
    const { closed } = await records();
    expect(closed.map((tab) => tab.closedAt)).toEqual([NOON + HOUR, NOON + HOUR, NOON + HOUR]);

    await pretend.person.close(idOf(MAIL));
    expect(await listed()).toEqual(
      notRestored.map((line) => (line === `${MAIL} open` ? `${MAIL} person` : line)),
    );
  });

  test.each(["before", "after"] as const)(
    "gives the same reasons when the first comparison stops %s its save",
    async (when) => {
      await begin(...windows);
      await quit();
      await pretend.restart({ restore: false });
      pretend.stopAt("save", when);
      await startAgain();
      await startAgain();
      expect(await listed()).toEqual(notRestored);
    },
  );

  test("gives the same reasons when the first save fails", async () => {
    await begin(...windows);
    await quit();
    await pretend.restart({ restore: false });
    pretend.fail("save");
    await startAgain();
    expectLogged(1);
    await pretend.person.open("https://dogwood.example/");
    expect(await listed()).toEqual([...notRestored, "https://dogwood.example/ open"].sort());
  });

  test("gives the same reasons when Chrome starts without a window", async () => {
    await begin([ACME]);
    await pretend.person.closeWindow(windowOf(ACME));
    pretend.quit();
    await pretend.restart({ restore: true });
    await startAgain();
    expect(await listed()).toEqual([`${ACME} open`]);

    pretend.stop();
    await startAgain();
    await pretend.person.openWindow([BIRCH]);
    expect(await listed()).toEqual([`${ACME} quit`, `${BIRCH} open`]);
  });
});

test("a restored tab's id is kept until a comparison that used it is saved", async () => {
  pretend = pretendChrome({ now: NOON, windows: [[{ url: ACME }]] });
  const elsewhere = 7;
  const restored = new Set([idOf(ACME), elsewhere]);
  const keeper = await createKeeper(restored);
  const compare = () => keeper.inTurn(() => keeper.sync());

  pretend.fail("save", "The disk is full.");
  await expect(compare()).rejects.toThrow("The disk is full.");
  expect(restored).toEqual(new Set([idOf(ACME), elsewhere]));

  const { saved, live } = await compare();
  expect(restored).toEqual(new Set([elsewhere]));
  expect(saved).toEqual([await openRecord(ACME)]);
  expect(live.map((tab) => tab.tabId)).toEqual([idOf(ACME)]);
});

describe("a tab Layby was reopening when it stopped", () => {
  const reopening = (key: string, url: string): ClosedTab => ({
    key,
    version: 1,
    state: "closed",
    url,
    title: key,
    windowId: 1,
    index: 0,
    pinned: false,
    group: null,
    active: false,
    openedAt: 1,
    lastUsed: 2,
    kept: true,
    pinnedBy: null,
    movedByHand: false,
    dormant: false,
    fromApp: false,
    askedForCopy: false,
    audible: false,
    joined: null,
    backAt: null,
    closedAt: 3,
    why: { kind: "person" },
    reopening: 4,
  });

  test("is open if it came back, and stays listed if it didn't", async () => {
    pretend = pretendChrome({ now: NOON, windows: [[{ url: ACME }]] });
    const store = await openStore();
    await store.write({ put: [reopening("acme", ACME), reopening("birch", BIRCH)] });
    await startAgain();

    const { open, closed } = await records();
    expect(open).toMatchObject([{ key: "acme", kept: true, openedAt: 1, tabId: idOf(ACME) }]);
    const { reopening: _, ...birch } = reopening("birch", BIRCH);
    expect(closed).toStrictEqual([birch]);
  });

  test("goes on waiting while Chrome reports no tabs", async () => {
    pretend = pretendChrome({ now: NOON, windows: [] });
    const store = await openStore();
    await store.write({ put: [reopening("acme", ACME)] });
    await startAgain();
    expect((await records()).closed).toStrictEqual([reopening("acme", ACME)]);

    await pretend.person.openWindow([BIRCH]);
    const { reopening: _, ...acme } = reopening("acme", ACME);
    expect((await records()).closed).toStrictEqual([acme]);
  });

  test("is only given up on at the first comparison", async () => {
    await begin([ACME]);
    const store = await openStore();
    await store.write({ put: [reopening("birch", BIRCH)] });
    await pretend.person.open(CEDAR);
    expect((await records()).closed).toStrictEqual([reopening("birch", BIRCH)]);
  });
});

describe("a tab Layby was closing when it stopped", () => {
  const leaving: Leaving = {
    to: "closed",
    why: { kind: "unused", ms: 5 * HOUR },
    closedAt: NOON - 7,
  };

  async function stopWhileClosing(): Promise<void> {
    await begin([ACME, BIRCH]);
    const store = await openStore();
    await store.write({ put: [{ ...(await openRecord(BIRCH)), leaving }] });
    pretend.stop();
    await pretend.settle();
  }

  test("is open once when it's still there, and closing it later is by hand", async () => {
    await stopWhileClosing();
    await startAgain();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    expect(pretend.tabs().map((tab) => tab.url)).toEqual([ACME, BIRCH]);

    await pretend.person.close(idOf(BIRCH));
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} person`]);
  });

  test("is listed once, with its reason and time, when it has gone", async () => {
    await stopWhileClosing();
    await pretend.person.close(idOf(BIRCH));
    await startAgain();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
    expect((await records()).closed).toMatchObject([{ why: leaving.why, closedAt: NOON - 7 }]);
  });

  test.each([
    ["open once when Chrome restores it", true, [`${ACME} open`, `${BIRCH} open`]],
    [
      "listed once when Chrome doesn't",
      false,
      [`${NEW_TAB} open`, `${ACME} quit`, `${BIRCH} unused`],
    ],
  ])("is %s after starting again", async (_, restore, expected) => {
    await stopWhileClosing();
    pretend.quit();
    await pretend.restart({ restore });
    await startAgain();
    expect(await listed()).toEqual(expected);
  });
});

describe("what a page can ask", () => {
  test("to look again", async () => {
    await begin([ACME, BIRCH]);
    pretend.fail("tabs.query");
    await pretend.person.close(idOf(BIRCH));
    expectLogged(1);

    expect(await ask({ do: "look" })).toEqual({ ok: true, undo: null });
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} person`]);
  });

  test("to look again, and hear when it failed", async () => {
    await begin([ACME]);
    pretend.fail("tabs.query");
    expect(await ask({ do: "look" })).toEqual({ ok: false, problem: "failed" });
    expectLogged(1);
  });

  test("to go to a tab", async () => {
    await begin([ACME, BIRCH], [CEDAR]);
    const { key } = await openRecord(BIRCH);
    expect(await ask({ do: "go", key })).toEqual({ ok: true, undo: null });
    expect(pretend.tabs().map((tab) => [tab.url, tab.active])).toEqual([
      [ACME, false],
      [BIRCH, true],
      [CEDAR, true],
    ]);
  });

  test("to go to a tab that has no record, is closed, or has just gone", async () => {
    await begin([ACME, BIRCH, CEDAR]);
    const gone = { ok: false, problem: "gone" };
    const { key: closed } = await openRecord(BIRCH);
    const { key: justGone } = await openRecord(CEDAR);
    await pretend.person.close(idOf(BIRCH));
    pretend.fail("tabs.query");
    await pretend.person.close(idOf(CEDAR));
    expectLogged(1);

    expect(await ask({ do: "go", key: "no-such-key" })).toEqual(gone);
    expect(await ask({ do: "go", key: closed })).toEqual(gone);
    expect(await ask({ do: "go", key: justGone })).toEqual(gone);
    expect(pretend.tabs().map((tab) => [tab.url, tab.active])).toEqual([[ACME, true]]);
  });

  test("to go to a tab while another is being dragged", async () => {
    await begin([ACME, BIRCH]);
    const { key } = await openRecord(BIRCH);
    pretend.drag(true);
    expect(await ask({ do: "go", key })).toEqual({ ok: false, problem: "dragging" });
  });

  test.each<[string, (closed: string, open: string) => Ask]>([
    ["pin a closed tab", (closed) => ({ do: "pin", key: closed, pinned: true })],
    ["reopen an open tab", (_, open) => ({ do: "reopen", key: open, windowId: 1 })],
    ["remove an open tab", (_, open) => ({ do: "remove", key: open })],
    ["undo what was never done", () => ({ do: "undo", id: "undo-acme" })],
  ])("to %s, which is refused and changes nothing", async (_, message) => {
    await begin([ACME, BIRCH]);
    await pretend.person.close(idOf(BIRCH));
    const [before, tabs] = [await records(), pretend.tabs()];
    const wanted = message(before.closed[0]!.key, before.open[0]!.key);
    expect(await ask(wanted)).toEqual({ ok: false, problem: "gone" });
    expect(await records()).toEqual(before);
    expect(pretend.tabs()).toEqual(tabs);
  });
});

test("a link from another app is recorded from the click, and a closed record drops it", async () => {
  await begin([ACME]);
  await saveSettings({ ...(await loadSettings(NOON)), linksOn: true });

  await pretend.person.fromApp(BIRCH, { leadsTo: CEDAR });
  expect((await openRecord(CEDAR)).arrival).toEqual({ asked: BIRCH, at: NOON });

  await pretend.person.close(idOf(CEDAR));
  const { closed } = await records();
  expect(closed.map((tab) => tab.url)).toEqual([CEDAR]);
  expect(closed[0]).not.toHaveProperty("arrival");
});
