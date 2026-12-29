import { openDB } from "idb";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { faviconUrl } from "../chrome/favicon";
import { chromeChecks } from "./chrome-checks";
import { type Call, type PretendChrome, type PretendTab, pretendChrome } from "./pretend-chrome";

const NOON = Date.UTC(2026, 11, 29, 12);
const MINUTE = 60_000;
const DRAGGING = "Tabs cannot be edited right now (user may be dragging a tab).";

let pretend: PretendChrome;
const setUp = (windows?: PretendTab[][]) => {
  pretend = pretendChrome({ now: NOON, windows });
  return pretend;
};

beforeEach(() => void setUp([[{ url: "https://acme.example/" }]]));
afterEach(() => pretend.remove());

const openNotes = () =>
  openDB("notes", 1, {
    upgrade: (db) => {
      db.createObjectStore("notes");
      db.createObjectStore("undo");
    },
  });
const saveNote = async (text: string) => {
  const db = await openNotes();
  await db.put("notes", text, "first");
};
const readNote = async () => (await openNotes()).get("notes", "first") as Promise<unknown>;

const addresses = () => pretend.tabs().map((tab) => tab.url);
const idOf = (url: string) => {
  const found = pretend.tabs().find((tab) => tab.url === url);
  if (!found) throw new Error(`No tab shows ${url}.`);
  return found.tabId;
};
const messageOf = async (call: Promise<unknown>) => {
  try {
    await call;
    return "no error";
  } catch (error) {
    return (error as Error).message;
  }
};

describe("the checks shared with real Chrome", () => {
  test.each(chromeChecks)("$name", async ({ run, expected }) => {
    const before = pretend.tabs();
    expect(await run()).toEqual(expected);
    expect(pretend.tabs()).toEqual(before);
  });
});

describe("the clock", () => {
  test("two timers fire in order, each at its own time", async () => {
    const fired: unknown[] = [];
    chrome.alarms.onAlarm.addListener((alarm) => fired.push([alarm.name, Date.now() - NOON]));
    await chrome.alarms.create("second", { when: NOON + 5 * MINUTE });
    await chrome.alarms.create("first", { delayInMinutes: 2 });
    await chrome.alarms.create("too late", { when: NOON + 10 * MINUTE + 1 });

    await pretend.tick(10 * MINUTE);

    expect(fired).toEqual([
      ["first", 2 * MINUTE],
      ["second", 5 * MINUTE],
    ]);
    expect(Date.now()).toBe(NOON + 10 * MINUTE);
    expect((await chrome.alarms.getAll()).map((alarm) => alarm.name)).toEqual(["too late"]);
  });

  test("a timer fires on the very millisecond it falls due", async () => {
    const fired: string[] = [];
    chrome.alarms.onAlarm.addListener((alarm) => fired.push(alarm.name));
    await chrome.alarms.create("due", { when: NOON + 1000 });
    await pretend.tick(999);
    expect(fired).toEqual([]);
    await pretend.tick(1);
    expect(fired).toEqual(["due"]);
  });

  test("two timers due at the same instant both fire, once each", async () => {
    const fired: unknown[] = [];
    chrome.alarms.onAlarm.addListener((alarm) => fired.push([alarm.name, Date.now() - NOON]));
    await chrome.alarms.create("one", { when: NOON + 1000 });
    await chrome.alarms.create("two", { when: NOON + 1000 });
    await pretend.tick(1000);
    await pretend.tick(1000);
    expect(fired).toHaveLength(2);
    expect(fired).toEqual(
      expect.arrayContaining([
        ["one", 1000],
        ["two", 1000],
      ]),
    );
    expect(await chrome.alarms.getAll()).toEqual([]);
  });

  test("a timer due now fires without moving the clock", async () => {
    const fired: string[] = [];
    chrome.alarms.onAlarm.addListener((alarm) => fired.push(alarm.name));
    await chrome.alarms.create("now", { when: NOON });
    await chrome.alarms.create("next", { when: NOON + 1 });
    await pretend.tick(0);
    expect(fired).toEqual(["now"]);
    expect(Date.now()).toBe(NOON);
  });

  test("a timer set by another timer fires in the same move of the clock", async () => {
    const fired: unknown[] = [];
    chrome.alarms.onAlarm.addListener((alarm) => {
      fired.push([alarm.name, Date.now() - NOON]);
      if (alarm.name === "one") void chrome.alarms.create("two", { when: Date.now() + 1000 });
    });
    await chrome.alarms.create("one", { when: NOON + 1000 });
    await pretend.tick(3000);
    expect(fired).toEqual([
      ["one", 1000],
      ["two", 2000],
    ]);
  });

  test("the clock stands still on its own", async () => {
    await pretend.settle();
    expect(Date.now()).toBe(NOON);
  });

  test.each([
    [{}, "Must set at least one of when, delayInMinutes, or periodInMinutes."],
    [{ when: NOON, delayInMinutes: 1 }, "Cannot set both when and delayInMinutes."],
  ])("a timer can't be set with %j", async (info, message) => {
    expect(
      await messageOf(chrome.alarms.create("wrong", info as chrome.alarms.AlarmCreateInfo)),
    ).toBe(message);
    expect(await chrome.alarms.getAll()).toEqual([]);
  });
});

describe("stopping and starting the background code", () => {
  test("stopping after a save keeps the save and runs nothing after it", async () => {
    const reached: string[] = [];
    pretend.stopAt("save", "after");
    await pretend.start(() => {
      void (async () => {
        await saveNote("kept");
        reached.push("after the save");
        await chrome.storage.local.set({ later: true });
      })();
    });

    expect(reached).toEqual([]);
    expect(await readNote()).toBe("kept");
    expect(await chrome.storage.local.get("later")).toEqual({});
  });

  test("stopping before a save doesn't save", async () => {
    const reached: string[] = [];
    pretend.stopAt("save", "before");
    await pretend.start(() => {
      void saveNote("lost").then(
        () => reached.push("saved"),
        () => reached.push("refused"),
      );
    });

    expect(reached).toEqual([]);
    expect(await readNote()).toBeUndefined();
  });

  test("a save that's under way when the code stops is undone", async () => {
    await saveNote("old");
    const reached: string[] = [];
    await pretend.start(() => {
      void (async () => {
        const db = await openNotes();
        const change = db.transaction("notes", "readwrite");
        await change.store.put("new", "first");
        void change.store.count().finally(() => reached.push("waiting request"));
        void change.done.finally(() => reached.push("finished"));
        pretend.stop();
        await change.store.put("newer", "second").finally(() => reached.push("later request"));
      })();
    });
    expect(reached).toEqual([]);
    expect(await readNote()).toBe("old");
  });

  test("opening the database for the first time can be interrupted", async () => {
    pretend.stopAt("database.open", "before");
    await pretend.start(() => void openNotes());
    await pretend.start(() => {
      void openNotes();
      pretend.stop();
    });
    pretend.stopAt("database.open", "after");
    const reached: string[] = [];
    await pretend.start(() => void openNotes().then(() => reached.push("opened")));

    expect(reached).toEqual([]);
    await saveNote("works");
    expect(await readNote()).toBe("works");
  });

  const calls: [Call, () => Promise<unknown>, () => unknown, unknown, unknown][] = [
    [
      "storage.set",
      () => chrome.storage.local.set({ a: 1 }),
      () => chrome.storage.local.get(),
      {},
      { a: 1 },
    ],
    [
      "alarms.create",
      () => chrome.alarms.create("a", { when: NOON + 1 }),
      async () => (await chrome.alarms.getAll()).length,
      0,
      1,
    ],
    [
      "tabs.create",
      () => chrome.tabs.create({ url: "https://new.example/", active: false }),
      addresses,
      ["https://one.example/", "https://two.example/"],
      ["https://one.example/", "https://two.example/", "https://new.example/"],
    ],
    [
      "tabs.remove",
      () => chrome.tabs.remove(idOf("https://one.example/")),
      addresses,
      ["https://one.example/", "https://two.example/"],
      ["https://two.example/"],
    ],
    [
      "tabs.update",
      () => chrome.tabs.update(idOf("https://two.example/"), { pinned: true }),
      () => pretend.tabs().map((tab) => tab.pinned),
      [false, false],
      [true, false],
    ],
    [
      "tabs.move",
      () => chrome.tabs.move(idOf("https://two.example/"), { index: 0 }),
      addresses,
      ["https://one.example/", "https://two.example/"],
      ["https://two.example/", "https://one.example/"],
    ],
    [
      "tabs.group",
      () => chrome.tabs.group({ tabIds: idOf("https://two.example/") }),
      () => pretend.tabs().map((tab) => tab.group),
      [null, null],
      [null, ""],
    ],
  ];

  describe.each(calls)("%s", (call, make, look, untouched, done) => {
    beforeEach(
      () => void setUp([[{ url: "https://one.example/" }, { url: "https://two.example/" }]]),
    );

    test("can stop the code before anything happens", async () => {
      const reached: string[] = [];
      pretend.stopAt(call, "before");
      await pretend.start(() => void make().finally(() => reached.push("answered")));
      expect(reached).toEqual([]);
      expect(await look()).toEqual(untouched);

      await pretend.start(() => void make().finally(() => reached.push("answered")));
      expect(reached).toEqual(["answered"]);
      expect(await look()).toEqual(done);
    });

    test("can stop the code once it's done", async () => {
      const reached: string[] = [];
      pretend.stopAt(call, "after");
      await pretend.start(() => void make().finally(() => reached.push("answered")));
      expect(reached).toEqual([]);
      expect(await look()).toEqual(done);

      await pretend.start(() => chrome.runtime.onMessage.addListener(() => {}));
      await messageOf((async () => make())());
      expect(await chrome.runtime.sendMessage("still running")).toBeUndefined();
    });

    test("can be refused once, changing nothing", async () => {
      pretend.fail(call, "Not today.");
      expect(await messageOf(make())).toBe("Not today.");
      expect(await look()).toEqual(untouched);
      await make();
      expect(await look()).toEqual(done);
    });
  });

  test("a query can be refused once, and can stop the code", async () => {
    pretend.fail("tabs.query");
    expect(await messageOf(chrome.tabs.query({}))).toBe("Chrome refused tabs.query.");
    expect(await chrome.tabs.query({})).toHaveLength(1);

    const reached: string[] = [];
    pretend.stopAt("tabs.query", "before");
    await pretend.start(() => void chrome.tabs.query({}).then(() => reached.push("answered")));
    expect(reached).toEqual([]);
  });

  test("code that was stopped hears nothing, and nothing it asks for is answered", async () => {
    const reached: string[] = [];
    await pretend.start(() => {
      chrome.tabs.onCreated.addListener(() => reached.push("event"));
      void chrome.tabs.query({}).then(() => reached.push("waiting call"));
      pretend.stop();
      chrome.tabs.onCreated.addListener(() => reached.push("late listener"));
      void chrome.tabs.query({}).then(() => reached.push("later call"));
      void openNotes().then(() => reached.push("later database"));
      void chrome.tabs.create({ url: "https://later.example/" });
    });
    await pretend.person.open("https://new.example/");
    expect(reached).toEqual([]);
    expect(addresses()).toEqual(["https://acme.example/", "https://new.example/"]);
  });

  test("a listener from before a save that stopped the code hears nothing later", async () => {
    const heard: string[] = [];
    pretend.stopAt("save", "after");
    await pretend.start(() => {
      chrome.tabs.onCreated.addListener(() => heard.push("old"));
      void saveNote("kept");
    });
    await pretend.person.open("https://one.example/");
    expect(heard).toEqual([]);

    await pretend.start(() => chrome.tabs.onCreated.addListener(() => heard.push("new")));
    await pretend.person.open("https://two.example/");
    expect(heard).toEqual(["new"]);
    expect(await readNote()).toBe("kept");
  });

  test("a call from before the stop isn't answered when its result comes after a new start", async () => {
    const id = await pretend.person.open("https://form.example/");
    pretend.asksBeforeLeaving(id);
    const answered: string[] = [];
    const remove = (from: string) => void chrome.tabs.remove(id).finally(() => answered.push(from));
    await pretend.start(() => remove("old"));
    pretend.stop();
    // A second call closes the page that is still asking.
    await pretend.start(() => remove("new"));
    await pretend.settle();

    expect(addresses()).toEqual(["https://acme.example/"]);
    expect(answered).toEqual(["new"]);
  });

  test("starting again keeps what was saved and none of the memory", async () => {
    const seen: unknown[] = [];
    const background = () => {
      let count = 0;
      chrome.tabs.onCreated.addListener(() => seen.push(++count));
      chrome.alarms.onAlarm.addListener((alarm) => seen.push(alarm.name));
    };
    await pretend.start(background);
    await saveNote("kept");
    await chrome.storage.session.set({ session: 1 });
    await chrome.alarms.create("timer", { when: NOON + MINUTE });
    await pretend.person.open("https://one.example/");
    await pretend.person.open("https://two.example/");

    await pretend.start(background);
    await pretend.person.open("https://three.example/");
    await pretend.tick(MINUTE);

    expect(seen).toEqual([1, 2, 1, "timer"]);
    expect(await readNote()).toBe("kept");
    expect(await chrome.storage.session.get()).toEqual({ session: 1 });
  });

  test("a timer that falls due while the code is stopped fires when it starts", async () => {
    const fired: unknown[] = [];
    const background = () =>
      chrome.alarms.onAlarm.addListener((alarm) => fired.push([alarm.name, Date.now() - NOON]));
    await pretend.start(background);
    await chrome.alarms.create("missed", { when: NOON + MINUTE });
    pretend.stop();
    await pretend.tick(2 * MINUTE);
    expect(fired).toEqual([]);
    await pretend.start(background);
    expect(fired).toEqual([["missed", 2 * MINUTE]]);
  });

  test("a listener added after an await misses the event that started the code", async () => {
    await pretend.start(() => {});
    await chrome.alarms.create("missed", { when: NOON + 1 });
    pretend.stop();
    await pretend.tick(1);
    const fired: string[] = [];
    await pretend.start(() => {
      void (async () => {
        await chrome.storage.local.get();
        chrome.alarms.onAlarm.addListener((alarm) => fired.push(alarm.name));
      })();
    });
    expect(fired).toEqual([]);
  });

  test("Chrome says when Layby is installed and when Chrome starts, and not otherwise", async () => {
    const heard: string[] = [];
    const background = () => {
      chrome.runtime.onInstalled.addListener(({ reason }) => heard.push(reason));
      chrome.runtime.onStartup.addListener(() => heard.push("startup"));
    };
    await pretend.start(background);
    await pretend.start(background);
    expect(heard).toEqual(["install"]);
    await pretend.restart({ restore: true });
    await pretend.start(background);
    expect(heard).toEqual(["install", "startup"]);
  });

  test("a profile with saved settings is already installed on its first start", async () => {
    await chrome.storage.local.set({ settings: { installedAt: NOON - MINUTE } });
    const heard: string[] = [];
    await pretend.start(() => {
      chrome.runtime.onInstalled.addListener(({ reason }) => heard.push(reason));
    });
    await pretend.update();
    expect(heard).toEqual(["update"]);
  });

  test("a connection opened before the stop says to reopen it", async () => {
    const db = await openNotes();
    pretend.stop();
    await pretend.settle();
    expect(() => db.transaction("notes")).toThrow(
      "This database was opened before the background code stopped. Reopen it.",
    );
  });
});

describe("a save that fails", () => {
  test("is refused, and none of it is kept", async () => {
    const db = await openNotes();
    await db.put("notes", "old", "first");
    const save = async (text: string) => {
      const change = db.transaction(["notes", "undo"], "readwrite");
      void change.objectStore("notes").put(text, "first");
      void change.objectStore("notes").put(text, "second");
      void change.objectStore("undo").put(text, "last");
      await change.done;
    };
    pretend.fail("save", "The disk is full.");

    await expect(save("new")).rejects.toMatchObject({
      name: "QuotaExceededError",
      message: "The disk is full.",
    });
    expect(await db.getAll("notes")).toEqual(["old"]);
    expect(await db.getAll("undo")).toEqual([]);

    await save("newer");
    expect(await db.getAll("notes")).toEqual(["newer", "newer"]);
    expect(await db.getAll("undo")).toEqual(["newer"]);
  });

  test("isn't used up by reading, even in a transaction that could write", async () => {
    await saveNote("old");
    pretend.fail("save");
    expect(await readNote()).toBe("old");
    const look = (await openNotes()).transaction("notes", "readwrite");
    expect(await look.store.getAll()).toEqual(["old"]);
    await look.done;
    expect(await messageOf(saveNote("new"))).toBe("Chrome refused save.");
    expect(await readNote()).toBe("old");
  });

  test("differs from a database that won't open", async () => {
    pretend.fail("database.open", "No database.");
    await expect(openNotes()).rejects.toMatchObject({
      name: "UnknownError",
      message: "No database.",
    });
    await saveNote("works");
    expect(await readNote()).toBe("works");
  });
});

describe("dragging", () => {
  test("refuses every change to tabs, then allows them again", async () => {
    const id = idOf("https://acme.example/");
    const groupId = await chrome.tabs.group({ tabIds: id });
    const changes = {
      create: () => chrome.tabs.create({ url: "https://new.example/", active: false }),
      update: () => chrome.tabs.update(id, { active: true }),
      move: () => chrome.tabs.move(id, { index: 0 }),
      group: () => chrome.tabs.group({ tabIds: id, groupId }),
      groupUpdate: () => chrome.tabGroups.update(groupId, { title: "Orders" }),
      groupMove: () => chrome.tabGroups.move(groupId, { index: 0 }),
      ungroup: () => chrome.tabs.ungroup(id),
      discard: () => chrome.tabs.discard(id),
      remove: async () => {
        const [last] = (await chrome.tabs.query({})).slice(-1);
        await chrome.tabs.remove(last?.id ?? 0);
      },
    };
    const outcomes = async () => {
      const messages: Record<string, string> = {};
      for (const [name, change] of Object.entries(changes)) {
        messages[name] = await messageOf(change());
      }
      return messages;
    };
    const all = (message: string) =>
      Object.fromEntries(Object.keys(changes).map((name) => [name, message]));

    pretend.drag(true);
    const before = pretend.tabs();
    expect(await outcomes()).toEqual(all(DRAGGING));
    expect(pretend.tabs()).toEqual(before);

    pretend.drag(false);
    expect(await outcomes()).toEqual(all("no error"));
  });
});

describe("a page that asks before leaving", () => {
  test("comes to the front and holds its removal until the person leaves", async () => {
    const other = idOf("https://acme.example/");
    const asking = await pretend.person.open("https://form.example/", { active: false });
    pretend.asksBeforeLeaving(asking);
    const heard: unknown[] = [];
    chrome.tabs.onActivated.addListener(({ tabId }) => heard.push(["front", tabId]));
    chrome.tabs.onRemoved.addListener((tabId) => heard.push(["removed", tabId]));
    void chrome.tabs.remove(asking).then(() => heard.push("answered"));

    await pretend.settle();
    expect(heard).toEqual([["front", asking]]);
    expect(addresses()).toEqual(["https://acme.example/", "https://form.example/"]);

    await pretend.answerLeaving(asking, true);
    expect(heard).toEqual([["front", asking], ["removed", asking], ["front", other], "answered"]);
    expect(addresses()).toEqual(["https://acme.example/"]);
  });

  test("stays when the person says so, and the call is still not answered", async () => {
    const asking = await pretend.person.open("https://form.example/");
    pretend.asksBeforeLeaving(asking);
    let answers = 0;
    void chrome.tabs.remove(asking).then(() => answers++);
    await pretend.settle();
    await pretend.answerLeaving(asking, false);
    expect(answers).toBe(0);
    expect(addresses()).toContain("https://form.example/");

    void chrome.tabs.remove(asking).then(() => answers++);
    await pretend.settle();
    await pretend.answerLeaving(asking, true);
    expect(answers).toBe(2);
  });

  test("can only be answered once each time it asks, as in Chrome", async () => {
    const asking = await pretend.person.open("https://form.example/");
    pretend.asksBeforeLeaving(asking);
    await pretend.person.close(asking);
    await pretend.answerLeaving(asking, false);
    expect(await messageOf(pretend.answerLeaving(asking, true))).toBe(
      `Tab ${asking} isn't asking "Leave site?".`,
    );
    expect(addresses()).toContain("https://form.example/");
  });

  test("asks a person closing it too", async () => {
    const asking = await pretend.person.open("https://form.example/");
    pretend.asksBeforeLeaving(asking);
    await pretend.person.close(asking);
    expect(addresses()).toContain("https://form.example/");
    await pretend.answerLeaving(asking, true);
    expect(addresses()).toEqual(["https://acme.example/"]);
  });

  test("can't be answered when nobody has asked, or closed with its window", async () => {
    const asking = await pretend.person.open("https://form.example/");
    expect(await messageOf(pretend.answerLeaving(asking, true))).toBe(
      `Tab ${asking} isn't asking "Leave site?".`,
    );
    pretend.asksBeforeLeaving(asking);
    const { windowId } = await chrome.tabs.get(asking);
    expect(await messageOf(pretend.person.closeWindow(windowId))).toBe(
      "Close a tab that asks before leaving on its own, not with its window.",
    );
  });
});

describe("quitting and starting Chrome", () => {
  const windows: PretendTab[][] = [
    [
      { url: "https://mail.example/", pinned: true },
      { url: "https://acme.example/", active: true },
      { url: "https://orders.example/", group: { title: "Orders", color: "green" } },
    ],
    [{ url: "https://second.example/" }],
  ];

  test("while quitting, tabs lose pins and groups, queries fail, and no removal arrives", async () => {
    setUp(windows);
    const heard: unknown[] = [];
    await pretend.start(() => {
      chrome.tabs.onUpdated.addListener((id, change) => {
        heard.push(change);
        void messageOf(chrome.tabs.query({})).then((message) => heard.push(message));
      });
      chrome.tabs.onRemoved.addListener(() => heard.push("removed"));
      chrome.tabGroups.onRemoved.addListener((group) => heard.push(group.title));
    });
    pretend.quit();
    await pretend.settle();

    const quitting = "The browser is shutting down.";
    expect(heard).toHaveLength(5);
    expect(heard).toEqual(
      expect.arrayContaining([{ pinned: false }, { groupId: -1 }, "Orders", quitting, quitting]),
    );
    expect(pretend.tabs().map((tab) => [tab.pinned, tab.group])).toEqual(
      Array.from({ length: 4 }, () => [false, null]),
    );
    const id = idOf("https://acme.example/");
    expect(await messageOf(chrome.tabs.get(id))).toBe(quitting);
    expect(await messageOf(chrome.tabs.remove(id))).toBe(quitting);
    expect(await messageOf(chrome.windows.getAll())).toBe(quitting);
    expect(await messageOf(chrome.tabGroups.query({}))).toBe(quitting);
  });

  test.each(["quit", "crash"])("everything comes back with new ids after a %s", async (how) => {
    setUp(windows);
    const before = pretend.tabs();
    if (how === "quit") pretend.quit();
    await pretend.restart({ restore: true });
    const after = pretend.tabs();

    const place = ({ url, pinned, active, group }: (typeof after)[number]) => [
      url,
      pinned,
      active,
      group,
    ];
    expect(after.map(place)).toEqual([
      ["https://mail.example/", true, false, null],
      ["https://acme.example/", false, true, null],
      ["https://orders.example/", false, false, "Orders"],
      ["https://second.example/", false, true, null],
    ]);
    const ids = (tabs: typeof after) => tabs.flatMap((tab) => [tab.tabId, tab.windowId]);
    expect(ids(after).filter((id) => ids(before).includes(id))).toEqual([]);
  });

  test("a tab that was still loading comes back with its address", async () => {
    void chrome.tabs.create({ url: "https://slow.example/" });
    pretend.quit();
    await pretend.restart({ restore: true });
    expect((await chrome.tabs.query({})).map((tab) => tab.url)).toEqual([
      "https://acme.example/",
      "https://slow.example/",
    ]);
  });

  test("a page that asked before leaving no longer does once it's reopened", async () => {
    const asking = await pretend.person.open("https://form.example/");
    pretend.asksBeforeLeaving(asking);
    await pretend.person.close(asking);
    await pretend.answerLeaving(asking, true);
    await pretend.person.close(await pretend.person.reopenLast());
    expect(addresses()).toEqual(["https://acme.example/"]);
  });

  test("only pinned tabs come back when the session isn't restored", async () => {
    setUp(windows);
    pretend.quit();
    await pretend.restart({ restore: false });
    expect(pretend.tabs().map(({ url, pinned, active }) => [url, pinned, active])).toEqual([
      ["https://mail.example/", true, false],
      ["chrome://newtab/", false, true],
    ]);
    expect(await chrome.tabGroups.query({})).toEqual([]);
  });

  test("not even pinned tabs come back after a crash that isn't restored, as in Chrome", async () => {
    setUp(windows);
    await pretend.restart({ restore: false });
    expect(pretend.tabs().map(({ url, pinned, active }) => [url, pinned, active])).toEqual([
      ["chrome://newtab/", false, true],
    ]);
  });

  test("restored tabs have an address at once, and load when someone goes to them", async () => {
    setUp(windows);
    await pretend.restart({ restore: true });
    const id = idOf("https://orders.example/");
    expect(await chrome.tabs.get(id)).toMatchObject({
      url: "https://orders.example/",
      status: "unloaded",
    });
    await pretend.person.go(id);
    expect(await chrome.tabs.get(id)).toMatchObject({ status: "complete", active: true });
  });

  test("a restart resets when a tab was last used, unless someone had been to it", async () => {
    setUp([
      [
        { url: "https://seen.example/", active: true, lastAccessed: NOON - 5000 },
        { url: "https://unseen.example/", lastAccessed: NOON - 9000 },
      ],
    ]);
    await pretend.tick(1000);
    await pretend.restart({ restore: true });
    const tabs = await chrome.tabs.query({});
    expect(tabs.map((tab) => (tab.lastAccessed ?? 0) - NOON)).toEqual([-5000, 1000]);
  });

  test("the session is forgotten, and the rest is kept", async () => {
    await pretend.start(() => {});
    await chrome.storage.session.set({ session: 1 });
    await chrome.storage.local.set({ local: 1 });
    await chrome.alarms.create("timer", { when: NOON + 1 });
    await saveNote("kept");
    await pretend.restart({ restore: true });

    expect(await chrome.storage.session.get()).toEqual({});
    expect(await chrome.storage.local.get()).toEqual({ local: 1 });
    expect((await chrome.alarms.getAll()).map((alarm) => alarm.name)).toEqual(["timer"]);
    expect(await readNote()).toBe("kept");
  });
});

describe("what a person does", () => {
  const ACME = "https://acme.example/";
  const BIRCH = "https://birch.example/";
  const groupsOf = () => pretend.tabs().map((tab) => tab.group);
  const lookOf = async (title: string) => (await chrome.tabGroups.query({ title }))[0];

  test("groups tabs, moves and renames the group, looks inside and ungroups", async () => {
    const acme = idOf(ACME);
    const birch = await pretend.person.open(BIRCH);
    const cedar = await pretend.person.open("https://cedar.example/");

    await pretend.person.group([birch], "Orders");
    await pretend.person.group([cedar], "Orders");
    expect(groupsOf()).toEqual([null, "Orders", "Orders"]);

    await pretend.person.moveGroup("Orders", 0);
    expect(pretend.tabs().map((tab) => tab.tabId)).toEqual([birch, cedar, acme]);

    await pretend.person.renameGroup("Orders", "Invoices");
    await pretend.person.openGroup("Invoices", false);
    expect(await lookOf("Invoices")).toMatchObject({ collapsed: true });
    await pretend.person.openGroup("Invoices", true);
    expect(await lookOf("Invoices")).toMatchObject({ collapsed: false });

    await pretend.person.ungroup(birch);
    expect(groupsOf()).toEqual([null, "Invoices", null]);
  });

  test("pins a tab, and sound starts and stops", async () => {
    const id = idOf(ACME);
    const heard: unknown[] = [];
    chrome.tabs.onUpdated.addListener((_, change) => heard.push(change));

    await pretend.person.pin(id, true);
    await pretend.person.sound(id, true);
    await pretend.person.sound(id, true);
    await pretend.person.sound(id, false);

    expect(heard).toEqual([{ pinned: true }, { audible: true }, { audible: false }]);
  });

  const events = () => {
    const heard: unknown[] = [];
    chrome.tabs.onCreated.addListener((tab) => heard.push(["created", tab.url, tab.pendingUrl]));
    chrome.tabs.onUpdated.addListener((_, change) => heard.push(["updated", change]));
    chrome.tabs.onMoved.addListener((_, moved) =>
      heard.push(["moved", moved.fromIndex, moved.toIndex]),
    );
    chrome.tabs.onRemoved.addListener((_, removed) =>
      heard.push(["removed", removed.isWindowClosing]),
    );
    return heard;
  };

  test("opening a tab reports a pending address first", async () => {
    const heard = events();
    const id = await pretend.person.open("https://new.example/", { active: false });
    expect(heard).toEqual([
      ["created", "", "https://new.example/"],
      ["updated", { status: "loading", url: "https://new.example/" }],
      ["updated", { title: "https://new.example/" }],
      ["updated", { status: "complete" }],
    ]);
    expect(pretend.tabs().map(({ tabId, active }) => [tabId === id, active])).toEqual([
      [false, true],
      [true, false],
    ]);
  });

  test("a javascript: address doesn't open, as in Chrome", async () => {
    const before = pretend.tabs();
    expect(await messageOf(chrome.tabs.create({ url: "javascript:alert(1)" }))).toMatch(
      /^JavaScript URLs are not allowed/,
    );
    expect(pretend.tabs()).toEqual(before);
  });

  test("opening a tab is answered before the page arrives", async () => {
    const heard = events();
    void chrome.tabs.create({ url: "https://new.example/" }).then(async ({ id = 0 }) => {
      const { url, pendingUrl } = await chrome.tabs.get(id);
      heard.push(["answered", url, pendingUrl]);
    });
    await pretend.settle();
    expect(heard.slice(0, 3)).toEqual([
      ["created", "", "https://new.example/"],
      ["answered", "", "https://new.example/"],
      ["updated", { status: "loading", url: "https://new.example/" }],
    ]);
  });

  test("opening a window puts it in front, with its first tab showing", async () => {
    const focused: number[] = [];
    chrome.windows.onFocusChanged.addListener((id) => focused.push(id));
    const windowId = await pretend.person.openWindow(["https://a.example/", "https://b.example/"]);
    expect(focused).toEqual([windowId]);
    expect((await chrome.windows.getCurrent()).id).toBe(windowId);
    const active = await chrome.tabs.query({ active: true, currentWindow: true });
    expect(active.map((tab) => tab.url)).toEqual(["https://a.example/"]);

    await pretend.person.go(idOf("https://acme.example/"));
    expect(focused).toHaveLength(2);
    expect(await chrome.tabs.query({ currentWindow: true })).toMatchObject([
      { url: "https://acme.example/" },
    ]);
  });

  test("going to another address keeps the tab and changes its title", async () => {
    const id = idOf("https://acme.example/");
    await pretend.person.navigate(id, "https://acme.example/orders", "Orders");
    expect(await chrome.tabs.get(id)).toMatchObject({
      url: "https://acme.example/orders",
      title: "Orders",
    });
  });

  test("moving a tab reports where it went", async () => {
    await pretend.person.open("https://new.example/");
    const heard = events();
    await pretend.person.move(idOf("https://new.example/"), 0);
    expect(heard).toEqual([["moved", 1, 0]]);
    expect(addresses()).toEqual(["https://new.example/", "https://acme.example/"]);
  });

  test("closing a window reports each tab as closing with it", async () => {
    const windowId = await pretend.person.openWindow(["https://a.example/", "https://b.example/"]);
    const heard = events();
    await pretend.person.closeWindow(windowId);
    expect(heard).toEqual([
      ["removed", true],
      ["removed", true],
    ]);
    expect(addresses()).toEqual(["https://acme.example/"]);

    await pretend.person.reopenLast();
    expect(addresses()).toEqual([
      "https://acme.example/",
      "https://a.example/",
      "https://b.example/",
    ]);
  });

  test("a reopened tab has its address at once, a new id, and its old place and group", async () => {
    setUp([
      [
        { url: "https://pin.example/", pinned: true },
        { url: "https://a.example/", group: { title: "Orders" } },
        { url: "https://b.example/", group: { title: "Orders" } },
        { url: "https://c.example/", active: true },
      ],
    ]);
    const old = idOf("https://a.example/");
    await pretend.person.close(old);
    await pretend.person.close(idOf("https://pin.example/"));
    const heard = events();
    const pin = await pretend.person.reopenLast();
    const tab = await pretend.person.reopenLast();

    expect(heard.filter((event) => (event as unknown[])[0] === "created")).toEqual([
      ["created", "https://pin.example/", "https://pin.example/"],
      ["created", "https://a.example/", "https://a.example/"],
    ]);
    expect(tab).not.toBe(old);
    expect(
      pretend
        .tabs()
        .map(({ tabId, url, pinned, group }) => [
          tabId === tab || tabId === pin,
          url,
          pinned,
          group,
        ]),
    ).toEqual([
      [true, "https://pin.example/", true, null],
      [true, "https://a.example/", false, "Orders"],
      [false, "https://b.example/", false, "Orders"],
      [false, "https://c.example/", false, null],
    ]);
  });

  test("a tab closed from the middle of a group reopens there", async () => {
    const group = { title: "Orders" };
    const urls = ["https://a.example/", "https://b.example/", "https://c.example/"];
    setUp([urls.map((url) => ({ url, group }))]);
    await pretend.person.close(idOf("https://b.example/"));
    await pretend.person.reopenLast();
    expect(pretend.tabs().map((tab) => [tab.url, tab.group])).toEqual(
      urls.map((url) => [url, "Orders"]),
    );
  });

  test("a group that has gone comes back with its last tab", async () => {
    setUp([
      [{ url: "https://a.example/" }, { url: "https://b.example/", group: { title: "Orders" } }],
    ]);
    await pretend.person.close(idOf("https://b.example/"));
    expect(await chrome.tabGroups.query({})).toEqual([]);
    await pretend.person.reopenLast();
    expect(pretend.tabs().map((tab) => tab.group)).toEqual([null, "Orders"]);
  });

  test("reopening needs something closed", async () => {
    expect(await messageOf(pretend.person.reopenLast())).toBe("Nothing has been closed.");
  });

  test("moving to another window reports leaving one and joining the other", async () => {
    const windowId = await pretend.person.openWindow(["https://a.example/"]);
    await pretend.person.open("https://b.example/", { windowId });
    const from = pretend.tabs()[0]?.windowId;
    const heard: unknown[] = [];
    chrome.tabs.onDetached.addListener((_, left) => heard.push(["left", left]));
    chrome.tabs.onAttached.addListener((_, joined) => heard.push(["joined", joined]));
    await chrome.tabs.move(idOf("https://b.example/"), { windowId: from, index: 0 });
    expect(heard).toEqual([
      ["left", { oldWindowId: windowId, oldPosition: 1 }],
      ["joined", { newWindowId: from, newPosition: 0 }],
    ]);
  });

  test("a tab from another window can't land between two of a group", async () => {
    const group = { title: "Orders" };
    setUp([
      [
        { url: "https://a.example/", group },
        { url: "https://b.example/", group },
      ],
      [{ url: "https://c.example/" }],
    ]);
    const before = pretend.tabs();
    const windowId = before[0]?.windowId;
    const move = chrome.tabs.move(idOf("https://c.example/"), { windowId, index: 1 });
    expect(await messageOf(move)).toBe(
      "Tab operation is invalid as the specified input would disrupt group continuity in the tab strip.",
    );
    expect(pretend.tabs()).toEqual(before);
  });

  test("tabs are found by not being in front, and by being in another window", async () => {
    setUp([
      [{ url: "https://a.example/", active: true }, { url: "https://b.example/" }],
      [{ url: "https://c.example/" }, { url: "https://d.example/", active: true }],
    ]);
    await pretend.person.go(idOf("https://a.example/"));
    const found = async (wanted: chrome.tabs.QueryInfo) =>
      (await chrome.tabs.query(wanted)).map((tab) => tab.url);
    expect(await found({ active: false })).toEqual(["https://b.example/", "https://c.example/"]);
    expect(await found({ currentWindow: false })).toEqual([
      "https://c.example/",
      "https://d.example/",
    ]);
    expect(await found({ active: false, currentWindow: false })).toEqual(["https://c.example/"]);
  });

  test("bringing another window to the front reports it, once", async () => {
    setUp([[{ url: "https://a.example/" }], [{ url: "https://b.example/" }]]);
    await pretend.person.go(idOf("https://a.example/"));
    const other = pretend.tabs().find((tab) => tab.url === "https://b.example/")!.windowId;
    const focused: number[] = [];
    chrome.windows.onFocusChanged.addListener((id) => focused.push(id));

    expect(await chrome.windows.update(other, { focused: true })).toMatchObject({
      id: other,
      focused: true,
    });
    await chrome.windows.update(other, { focused: true });
    await pretend.settle();
    expect(focused).toEqual([other]);
    expect((await chrome.windows.getCurrent()).id).toBe(other);
  });

  test("tabs are found by the kind of address", async () => {
    setUp([
      [
        { url: "https://acme.example/orders?page=2#top" },
        { url: "http://shop.acme.example:8080/" },
        { url: "https://notacme.example/" },
        { url: "chrome://settings/" },
      ],
    ]);
    const found = async (url: string) =>
      (await chrome.tabs.query({ url })).map((tab) => addresses().indexOf(tab.url ?? ""));
    expect(await found("*://*.acme.example/*")).toEqual([0, 1]);
    expect(await found("https://acme.example/orders?page=*")).toEqual([0]);
    expect(await found("https://acme.example/orders")).toEqual([]);
    expect(await found("http://*:8080/*")).toEqual([1]);
    expect(await found("http://*:9090/*")).toEqual([]);
    expect(await found("*://*/*")).toEqual([0, 1, 2]);
    expect(await messageOf(chrome.tabs.query({ url: "acme" }))).toBe("Invalid url pattern 'acme'");
  });
});

describe("a computer that sleeps", () => {
  function watch() {
    const fired: [string, number][] = [];
    const note = (name: string) => fired.push([name, Date.now() - NOON]);
    chrome.alarms.onAlarm.addListener((alarm) => note(alarm.name));
    return { fired, note };
  }

  test("fires what fell due once it wakes, earliest first and not before", async () => {
    const { fired, note } = watch();
    await chrome.alarms.create("later", { when: NOON + 3 * MINUTE });
    await chrome.alarms.create("tonight", { when: NOON + 90 * MINUTE });
    setTimeout(note, MINUTE, "timeout");

    pretend.sleep(60 * MINUTE);
    expect(Date.now()).toBe(NOON + 60 * MINUTE);
    expect(fired).toEqual([]);
    await pretend.settle();

    expect(fired).toEqual([
      ["timeout", 60 * MINUTE],
      ["later", 60 * MINUTE],
    ]);
  });

  test("moves the clock on while the background code is stopped", async () => {
    pretend.stop();
    pretend.sleep(MINUTE);
    expect(Date.now()).toBe(NOON + MINUTE);
  });
});

describe("a timeout of a second or longer", () => {
  test("waits for the pretend clock, and can be called off", async () => {
    const fired: string[] = [];
    setTimeout(() => fired.push("kept"), 5000);
    const dropped = setTimeout(() => fired.push("dropped"), 5000);
    clearTimeout(dropped);

    await pretend.tick(4999);
    expect(fired).toEqual([]);
    await pretend.tick(1);
    expect(fired).toEqual(["kept"]);
  });

  test("is lost when the background code stops", async () => {
    const fired: string[] = [];
    await pretend.start(() => void setTimeout(() => fired.push("old"), 5000));
    pretend.stop();
    await pretend.start(() => {});

    await pretend.tick(MINUTE);

    expect(fired).toEqual([]);
  });
});

describe("messages", () => {
  test("reach a listener in the same page, which can answer later", async () => {
    chrome.runtime.onMessage.addListener((message, _, sendResponse) => {
      void chrome.tabs.query({}).then((tabs) => sendResponse([message, tabs.length]));
      return true;
    });
    expect(await chrome.runtime.sendMessage({ do: "look" })).toEqual([{ do: "look" }, 1]);
  });

  test("are refused when nothing listens", async () => {
    expect(await messageOf(chrome.runtime.sendMessage({ do: "look" }))).toBe(
      "Could not establish connection. Receiving end does not exist.",
    );
  });

  test("come back empty when a listener doesn't answer", async () => {
    chrome.runtime.onMessage.addListener(() => {});
    expect(await chrome.runtime.sendMessage({ do: "look" })).toBeUndefined();
  });

  test("fail when the background code stops before answering", async () => {
    await pretend.start(() => chrome.runtime.onMessage.addListener(() => true));
    const answer = messageOf(chrome.runtime.sendMessage({ do: "look" }));
    await pretend.settle();
    pretend.stop();
    expect(await answer).toBe(
      "A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received",
    );
  });

  test("can't be answered with a promise, which older Chromes ignore", async () => {
    chrome.runtime.onMessage.addListener((() => Promise.resolve("answer")) as () => void);
    expect(await messageOf(chrome.runtime.sendMessage({ do: "look" }))).toBe(
      "Chrome 121 ignores a promise from onMessage. Use sendResponse.",
    );
  });
});

test("settling waits for what a page does when it hears of a save", async () => {
  const page = new BroadcastChannel("layby");
  const background = new BroadcastChannel("layby");
  const read: unknown[] = [];
  page.addEventListener("message", () => void readNote().then((note) => read.push(note)));
  void saveNote("new").then(() => background.postMessage("open"));
  await pretend.settle();
  page.close();
  background.close();
  expect(read).toEqual(["new"]);
});

test("settling waits for a broadcast that nothing else follows", async () => {
  const from = new BroadcastChannel("layby");
  const to = new BroadcastChannel("layby");
  const heard: unknown[] = [];
  to.addEventListener("message", ({ data }) => heard.push(data));
  for (let count = 1; count <= 50; count++) {
    from.postMessage(count);
    await pretend.settle();
    expect(heard).toHaveLength(count);
  }
  from.close();
  to.close();
});

test("each address has its own icon, drawn without the network", () => {
  const icon = (address: string) =>
    chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(address)}&size=32`);
  expect(icon("https://acme.example/")).toMatch(/^data:image\/svg\+xml,/);
  expect(icon("https://acme.example/")).toBe(icon("https://acme.example/"));
  expect(icon("https://acme.example/")).not.toBe(icon("https://orders.example/"));
});

test("an icon can be told its page after getURL, as in Chrome", () => {
  const start = "data:image/svg+xml,";
  const icons = ["https://acme.example/", "https://orders.example/"].map(faviconUrl);
  for (const icon of icons) {
    expect(icon.slice(0, start.length)).toBe(start);
    expect(decodeURIComponent(icon.slice(start.length))).toMatch(/^<svg [^?]*<\/svg>$/);
  }
  expect(icons[0]).not.toBe(icons[1]);

  const address = `${chrome.runtime.getURL("/_favicon/")}?pageUrl=x`;
  pretend.remove();
  expect(new URL(address).href).toBe(address);
});

describe("what isn't covered", () => {
  test.each<[string, () => unknown]>([
    ["chrome.tabs.duplicate", () => chrome.tabs.duplicate(1)],
    ["chrome.bookmarks.search", () => chrome.bookmarks.search("acme")],
    ["chrome.storage.sync.get", () => chrome.storage.sync.get()],
    ["chrome.tabs.onZoomChange.addListener", () => chrome.tabs.onZoomChange.addListener(() => {})],
    ["chrome.tabs.query with audible", () => chrome.tabs.query({ audible: true })],
    ["chrome.tabs.update with openerTabId", () => chrome.tabs.update(1, { openerTabId: 2 })],
    [
      "chrome.alarms.create with periodInMinutes",
      () => chrome.alarms.create({ periodInMinutes: 1 }),
    ],
  ])("%s throws an error naming it", (name, call) => {
    expect(call).toThrow(`The pretend Chrome doesn't cover ${name}.`);
  });
});

test("removing it puts the real globals back", () => {
  pretend.remove();
  const before = [Date.now, globalThis.indexedDB, globalThis.chrome, globalThis.IDBKeyRange];
  setUp();
  expect(Date.now()).toBe(NOON);
  expect(globalThis.indexedDB).toBeDefined();
  setUp();
  pretend.remove();
  expect([Date.now, globalThis.indexedDB, globalThis.chrome, globalThis.IDBKeyRange]).toEqual(
    before,
  );
});

test("unloading a tab asks nothing, though its page would ask before closing", async () => {
  const id = await pretend.person.open("https://form.example/", { active: false });
  pretend.asksBeforeLeaving(id);

  const unloaded = await chrome.tabs.discard(id);

  expect(unloaded).toMatchObject({ discarded: true, status: "unloaded" });
});

test("a second removal closes a page that is asking", async () => {
  const id = await pretend.person.open("https://form.example/", { active: false });
  pretend.asksBeforeLeaving(id);
  const first = chrome.tabs.remove(id);
  await pretend.settle();
  expect(addresses()).toContain("https://form.example/");

  await chrome.tabs.remove(id);
  await first;

  expect(addresses()).toEqual(["https://acme.example/"]);
});

test("no helper is installed to begin with", async () => {
  const port = chrome.runtime.connectNative("layby.helper");
  const error = new Promise((resolve) =>
    port.onDisconnect.addListener(() => resolve(chrome.runtime.lastError?.message)),
  );

  expect(await error).toBe("Specified native messaging host not found.");
});

describe("pages starting", () => {
  const listen = () => {
    const heard: unknown[] = [];
    chrome.tabs.onCreated.addListener(() => heard.push("created"));
    chrome.webNavigation.onBeforeNavigate.addListener(({ url }) => heard.push(["asked", url]));
    chrome.webNavigation.onCommitted.addListener((page) =>
      heard.push([page.transitionType, page.transitionQualifiers, page.url]),
    );
    return heard;
  };

  test("a link from another app comes to the front, labelled as a start page", async () => {
    const heard = listen();
    const id = await pretend.person.fromApp("https://birch.example/");

    expect(heard).toEqual([
      "created",
      ["asked", "https://birch.example/"],
      ["start_page", [], "https://birch.example/"],
    ]);
    expect(pretend.tabs().at(-1)).toMatchObject({ tabId: id, active: true });
  });

  test("a redirected link from another app keeps the clicked address for the start", async () => {
    const heard = listen();
    await pretend.person.fromApp("https://birch.example/go", {
      leadsTo: "https://birch.example/orders",
    });

    expect(heard).toEqual([
      "created",
      ["asked", "https://birch.example/go"],
      ["start_page", ["server_redirect"], "https://birch.example/orders"],
    ]);
  });

  test("typed addresses, bookmarks, links, reloads and going back have their labels", async () => {
    const id = await pretend.person.fromApp("https://birch.example/");
    const labels: unknown[] = [];
    chrome.webNavigation.onCommitted.addListener((page) =>
      labels.push([page.transitionType, page.transitionQualifiers.includes("forward_back")]),
    );
    await pretend.person.navigate(id, "https://birch.example/orders");
    await pretend.person.back(id);
    await pretend.person.bookmark(id, "https://birch.example/saved");
    await chrome.tabs.reload(id);
    await pretend.settle();
    const linked = await pretend.person.link(id, "https://cedar.example/");
    await pretend.person.close(linked);
    await pretend.person.reopenLast();

    expect(labels).toEqual([
      ["typed", false],
      ["start_page", true],
      ["auto_bookmark", false],
      ["reload", false],
      ["link", false],
      ["reload", false],
    ]);
  });
});

describe("windows", () => {
  test("a tab can't be created when there is no window", async () => {
    await pretend.person.close(idOf("https://acme.example/"));

    expect(await messageOf(chrome.tabs.create({ url: "https://birch.example/" }))).toBe(
      "No current window",
    );
  });

  test("a refused new window leaves no window behind", async () => {
    pretend.fail("windows.create");
    await messageOf(chrome.windows.create({ url: "https://birch.example/" }));

    expect(await chrome.windows.getAll()).toHaveLength(1);
  });
});
