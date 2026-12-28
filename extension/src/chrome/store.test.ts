import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { openDB } from "idb";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { ClosedTab, OpenTab, SavedTab, SnoozedTab, Undo } from "../tabs/saved-tab";
import { openStore, type Store } from "./store";
import { refusal } from "./tabs";

beforeEach(() => {
  globalThis.indexedDB = new IDBFactory();
});

const common = (key: string) => ({
  key,
  version: 1 as const,
  url: `https://acme.example/${key}`,
  title: key,
  windowId: 1,
  index: 0,
  pinned: false,
  group: null,
  active: false,
  openedAt: 1,
  lastUsed: 2,
  kept: false,
  pinnedBy: null,
  movedByHand: false,
  dormant: false,
  fromApp: false,
  askedForCopy: false,
  audible: false,
  joined: null,
  backAt: null,
});

const openTab = (key: string, tabId = 1): OpenTab => ({
  ...common(key),
  state: "open",
  tabId,
  leaving: null,
  moving: false,
  notBefore: null,
});

const closedTab = (key: string, closedAt = 10): ClosedTab => ({
  ...common(key),
  state: "closed",
  closedAt,
  why: { kind: "person" },
});

const snoozedTab = (key: string, snoozedAt = 10): SnoozedTab => ({
  ...common(key),
  state: "snoozed",
  snoozedAt,
  until: 1000,
});

const undoOf = (...before: SavedTab[]): Undo => ({ id: "undo-acme", madeAt: 50, before });

const keys = (tabs: SavedTab[]) => tabs.map((tab) => tab.key);

/** The messages the job sent to the pages, in name order. */
async function announced(job: () => Promise<unknown>): Promise<string[]> {
  const heard: string[] = [];
  const pages = new BroadcastChannel("layby");
  const finished = new Promise<void>((resolve) => {
    pages.onmessage = ({ data }) => (data === "end" ? resolve() : heard.push(data));
  });
  await job();
  const end = new BroadcastChannel("layby");
  end.postMessage("end");
  end.close();
  await finished;
  pages.close();
  return heard.sort();
}

test("closed tabs come newest first", async () => {
  const store = await openStore();
  await store.write({ put: [closedTab("b", 20), closedTab("a", 30), closedTab("c", 10)] });

  expect(await store.closed()).toStrictEqual([
    closedTab("a", 30),
    closedTab("b", 20),
    closedTab("c", 10),
  ]);
  expect(await store.closedCount()).toBe(3);
});

async function filled(): Promise<Store> {
  const store = await openStore();
  await store.write({
    put: [openTab("open"), closedTab("closed")],
    undo: undoOf(openTab("open")),
  });
  return store;
}

async function expectUntouched(store: Store) {
  expect(await store.open()).toStrictEqual([openTab("open")]);
  expect(await store.closed()).toStrictEqual([closedTab("closed")]);
  expect(await store.undo()).toStrictEqual(undoOf(openTab("open")));
}

test("one write persists a new tab, a removal and a replacement undo", async () => {
  const store = await filled();
  const added = openTab("new", 2);
  const replacement = { id: "undo-birch", madeAt: 60, before: [closedTab("closed")] };

  await store.write({ put: [added], remove: ["closed"], undo: replacement });

  const reopened = await openStore();
  expect(await reopened.open()).toStrictEqual([openTab("open"), added]);
  expect(await reopened.closed()).toStrictEqual([]);
  expect(await reopened.undo()).toStrictEqual(replacement);
});

test("a write with one bad record saves nothing and announces nothing", async () => {
  const store = await filled();
  const bad = { ...closedTab("bad"), url: 5 } as unknown as ClosedTab;

  const messages = await announced(async () => {
    await expect(
      store.write({
        put: [closedTab("new"), bad, closedTab("later")],
        remove: ["closed"],
        undo: null,
      }),
    ).rejects.toMatchObject({ name: "ValiError" });
  });

  expect(messages).toStrictEqual([]);
  await expectUntouched(store);
});

test("a write the database refuses part way saves nothing and announces nothing", async () => {
  const store = await filled();
  const uncopyable = { ...undoOf(), extra: () => {} };

  const messages = await announced(async () => {
    await expect(
      store.write({ put: [closedTab("new")], remove: ["closed", "open"], undo: uncopyable }),
    ).rejects.toMatchObject({ name: "DataCloneError" });
  });

  expect(messages).toStrictEqual([]);
  await expectUntouched(store);
});

test("the 10,001st closed tab pushes out only the oldest", async () => {
  const store = await openStore();
  const many = Array.from({ length: 10_000 }, (_, i) => closedTab(`t${i + 1}`, i + 1));
  await store.write({ put: [openTab("open"), snoozedTab("snoozed", 0), ...many] });
  expect(await store.closedCount()).toBe(10_000);

  await store.write({ put: [closedTab("t10001", 10_001)] });

  const expected = Array.from({ length: 10_000 }, (_, i) => `t${10_001 - i}`);
  expect(keys(await store.closed())).toStrictEqual(expected);
  expect(keys(await store.get(["t1", "open", "snoozed"]))).toStrictEqual(["open", "snoozed"]);
}, 60_000);

describe("closed-tab recovery", () => {
  test("unreadable rows leave room for the latest 10,000 readable tabs", async () => {
    const store = await openStore();
    const database = await openDB("layby");
    const broken = [
      { key: "old-broken", state: "closed", closedAt: 0 },
      { key: "middle-broken", state: "closed", closedAt: 5_000 },
      { key: "new-broken", state: "closed", closedAt: 20_000 },
    ];
    for (const row of broken) await database.put("tabs", row);

    const many = Array.from({ length: 10_000 }, (_, i) => closedTab(`t${i + 1}`, i + 1));
    await store.write({ put: many });

    expect(await store.closedCount()).toBe(10_000);
    expect(await store.get(["t1"])).toStrictEqual([closedTab("t1", 1)]);

    await store.write({ put: [closedTab("t10001", 10_001)] });

    const expected = Array.from({ length: 10_000 }, (_, i) => `t${10_001 - i}`);
    expect(keys(await store.closed())).toStrictEqual(expected);
    for (const row of broken) {
      expect(await database.get("tabs", row.key)).toStrictEqual(row);
    }
    database.close();
  });

  test("a refused JavaScript address is reported as cannot open", () => {
    const error = new Error(
      "JavaScript URLs are not allowed in API based extension navigations. Use chrome.scripting.executeScript instead.",
    );
    expect(refusal(error)).toBe("cannot-open");
  });
});

test("a row that can't be read is skipped and stays in the database", async () => {
  const store = await openStore();
  const address = "https://acme.example/unreadable";
  const broken = [
    { key: "bad-closed", state: "closed", url: address, closedAt: 5, reopening: 6 },
    { key: "bad-open", state: "open", url: address, tabId: 7 },
  ];
  const database = await openDB("layby");
  for (const row of broken) await database.put("tabs", row);
  await database.put("undo", { id: "no-time" }, "last");

  expect(await store.open()).toStrictEqual([]);
  expect(await store.closed()).toStrictEqual([]);
  expect(await store.closedCount()).toBe(0);
  expect(await store.get(["bad-closed", "bad-open"])).toStrictEqual([]);
  expect(await store.away([address])).toStrictEqual([]);
  expect(await store.reopening()).toStrictEqual([]);
  expect(await store.undo()).toBeNull();
  expect(await database.getAll("tabs")).toStrictEqual(broken);
  database.close();
});

test("an unreadable row leaves readable neighbours in every lookup", async () => {
  const store = await openStore();
  const url = "https://acme.example/shared";
  const firstOpen = openTab("open-a", 1);
  const lastOpen = openTab("open-c", 3);
  const older = { ...closedTab("away-a", 10), url, reopening: 50 };
  const newer = { ...snoozedTab("away-c", 30), url, reopening: 70 };
  const broken = { ...closedTab("away-b", 20), url, tabId: 2, reopening: 60, title: null };
  await store.write({ put: [firstOpen, lastOpen, older, newer] });
  const database = await openDB("layby");
  try {
    await database.put("tabs", broken);

    expect(await store.open()).toStrictEqual([firstOpen, lastOpen]);
    expect(await store.get(["open-a", "away-a", "away-b", "away-c", "open-c"])).toStrictEqual([
      firstOpen,
      older,
      newer,
      lastOpen,
    ]);
    expect(await store.away([url])).toStrictEqual([newer, older]);
    expect(await store.reopening()).toStrictEqual([older, newer]);
    expect(await database.get("tabs", "away-b")).toStrictEqual(broken);
  } finally {
    database.close();
  }
});

test("away finds closed and snoozed tabs by address, newest first, but not open ones", async () => {
  const store = await openStore();
  const url = "https://acme.example/same";
  const other = "https://acme.example/other";
  await store.write({
    put: [
      { ...openTab("open"), url },
      { ...closedTab("older", 10), url },
      { ...snoozedTab("newest", 30), url },
      { ...closedTab("middle", 20), url: other },
      closedTab("elsewhere", 40),
    ],
  });

  expect(keys(await store.away([url, other, url]))).toStrictEqual(["newest", "middle", "older"]);
});

test("snoozed tabs come soonest first, without open or closed ones", async () => {
  const store = await openStore();
  const later = { ...snoozedTab("later"), until: 3000 };
  const sooner = { ...snoozedTab("sooner"), until: 2000 };
  await store.write({ put: [later, closedTab("closed"), openTab("open"), sooner] });

  expect(await store.snoozed()).toStrictEqual([sooner, later]);
});

test("reopening lists only the tabs marked as being opened again", async () => {
  const store = await openStore();
  await store.write({
    put: [
      { ...closedTab("closed"), reopening: 60 },
      { ...snoozedTab("snoozed"), reopening: 70 },
      closedTab("left"),
      openTab("open"),
    ],
  });

  expect(keys(await store.reopening()).sort()).toStrictEqual(["closed", "snoozed"]);
});

test("a record that changes state leaves nothing of the old state behind", async () => {
  const store = await openStore();
  await store.write({ put: [closedTab("acme")] });
  const reopened = {
    ...closedTab("acme"),
    state: "open" as const,
    tabId: 4,
    leaving: null,
    moving: false,
    notBefore: null,
  };

  await store.write({ put: [reopened] });

  expect(await store.open()).toStrictEqual([openTab("acme", 4)]);
  expect(await store.closed()).toStrictEqual([]);
  expect(await store.closedCount()).toBe(0);
});

test("undo is kept until it is replaced by null", async () => {
  const store = await openStore();
  expect(await store.undo()).toBeNull();

  await store.write({ undo: undoOf(closedTab("acme")) });
  await store.write({ put: [openTab("open")] });
  expect(await store.undo()).toStrictEqual(undoOf(closedTab("acme")));

  await store.write({ undo: null });
  expect(await store.undo()).toBeNull();
  const database = await openDB("layby");
  expect(await database.count("undo")).toBe(0);
  database.close();
});

test.each<[string, Parameters<Store["write"]>[0], string[]]>([
  ["a new open tab", { put: [openTab("new")] }, ["open"]],
  ["a new closed tab", { put: [closedTab("new")] }, ["closed"]],
  ["a new snoozed tab", { put: [snoozedTab("new")] }, ["closed"]],
  ["an open tab that closes", { put: [closedTab("open")] }, ["closed", "open"]],
  ["a closed tab that opens", { put: [openTab("closed")] }, ["closed", "open"]],
  ["removing a closed tab", { remove: ["closed"] }, ["closed"]],
  ["removing an open tab", { remove: ["open"] }, ["closed", "open"]],
  ["saving an undo", { undo: undoOf() }, ["closed"]],
  ["forgetting the undo", { undo: null }, ["closed"]],
  ["writing nothing", {}, []],
])("%s is announced", async (_, change, lists) => {
  const store = await filled();

  expect(await announced(() => store.write(change))).toStrictEqual(lists);
});

test("a write changing both lists announces each once", async () => {
  const store = await openStore();

  const messages = await announced(() =>
    store.write({ put: [openTab("open"), closedTab("closed"), snoozedTab("snoozed")] }),
  );

  expect(messages).toStrictEqual(["closed", "open"]);
});

test("removing an absent key announces nothing", async () => {
  const store = await filled();

  expect(await announced(() => store.write({ remove: ["absent"] }))).toStrictEqual([]);
});

test("a write posts its announcement after the transaction completes", async () => {
  const store = await openStore();
  const events: unknown[] = [];
  // Called below with the database as `this`.
  // oxlint-disable-next-line typescript/unbound-method
  const startTransaction = IDBDatabase.prototype.transaction;

  const start = vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (
    this: IDBDatabase,
    ...args
  ) {
    const transaction = startTransaction.apply(this, args);
    transaction.addEventListener("complete", () => events.push("complete"));
    return transaction;
  });
  const post = vi.spyOn(BroadcastChannel.prototype, "postMessage").mockImplementation((data) => {
    events.push(data);
  });

  try {
    await store.write({ put: [closedTab("closed")] });

    expect(events).toStrictEqual(["complete", "closed"]);
  } finally {
    post.mockRestore();
    start.mockRestore();
  }
});

test("an open connection makes way for a newer version", async () => {
  await openStore();

  const newer = await openDB("layby", 2);

  expect(newer.version).toBe(2);
  newer.close();
});
