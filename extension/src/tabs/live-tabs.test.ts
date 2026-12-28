import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { onChanged } from "../chrome/changes";
import { onAsk } from "../chrome/messages";
import { openStore } from "../chrome/store";
import * as tabs from "../chrome/tabs";
import { SearchResults } from "../features/search/SearchResults";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { createLiveTabs, type LiveTabs } from "./live-tabs";
import type { ClosedTab, OpenTab, SnoozedTab } from "./saved-tab";
import { startBackground } from "./start";

let pretend: PretendChrome;
afterEach(() => pretend.remove());

/** Stands in for the background code, which the popup asks before it shows anything. */
const answerLooks = () => onAsk(async () => ({ ok: true, undo: null }));

const common = {
  version: 1 as const,
  windowId: 1,
  index: 0,
  pinned: false,
  group: null,
  active: false,
  openedAt: 1,
  lastUsed: 1,
  kept: false,
  pinnedBy: null,
  movedByHand: false,
  dormant: false,
  fromApp: false,
  askedForCopy: false,
  audible: false,
  joined: null,
  backAt: null,
};
const openTab = (key: string, title: string): OpenTab => ({
  ...common,
  key,
  title,
  url: `https://acme.example/${key}`,
  state: "open",
  tabId: 7,
  leaving: null,
  moving: false,
  notBefore: null,
});
const closedTab = (key: string, title: string): ClosedTab => ({
  ...common,
  key,
  title,
  url: `https://acme.example/${key}`,
  state: "closed",
  closedAt: 2,
  why: { kind: "person" },
});

/** Keeps the next read unfinished until it's released. */
function holdRead() {
  const real = tabs.currentTabId;
  const asked = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  const spy = vi.spyOn(tabs, "currentTabId").mockImplementationOnce(async () => {
    const answer = await real();
    asked.resolve();
    await released.promise;
    return answer;
  });
  return { asked: asked.promise, release: released.resolve, spy };
}

const titles = (live: LiveTabs) => {
  const view = live.view();
  return view.status === "ready" ? view.open.map((tab) => tab.title) : view.status;
};

test("a change during a read causes one more read, and the last state wins", async () => {
  pretend = pretendChrome();
  answerLooks();
  const store = await openStore();
  await store.write({ put: [openTab("a", "Old name")] });
  await pretend.settle();
  const held = holdRead();
  const live = createLiveTabs();
  const stop = live.subscribe(() => {});
  expect(live.view()).toEqual({ status: "loading" });
  await held.asked;

  const heard = Promise.withResolvers<void>();
  const stopHearing = onChanged(() => heard.resolve());
  await store.write({ put: [openTab("a", "New name")] });
  await heard.promise;
  // Long enough for a second read, if one were running, to finish before the held one.
  await pretend.settle();
  held.release();
  await pretend.settle();

  expect(titles(live)).toEqual(["New name"]);
  expect(held.spy).toHaveBeenCalledTimes(2);
  held.spy.mockRestore();
  stopHearing();
  stop();
});

test("typing on while the closed list is read ends with results for the last words", async () => {
  pretend = pretendChrome();
  answerLooks();
  const store = await openStore();
  await store.write({
    put: [openTab("a", "Orders"), closedTab("b", "Bakery menu"), closedTab("c", "Backoff notes")],
  });
  await pretend.settle();
  const live = createLiveTabs();
  const stop = live.subscribe(() => {});
  await pretend.settle();
  expect(live.closed()).toBeNull();

  let query = "ba";
  let shown = "";
  const render = () => {
    shown = renderToStaticMarkup(
      createElement(SearchResults, { query, open: [], closed: live.closed(), onOpen: () => {} }),
    );
  };
  const stopSearching = live.subscribeClosed(render);
  render();
  // Nothing has been read yet, so it's too soon to say nothing matches.
  expect(shown).toBe("");
  query = "back";
  render();
  await pretend.settle();

  expect(shown).toContain('title="Backoff notes"');
  expect(shown).not.toContain("Bakery menu");
  query = "zebra";
  render();
  expect(shown).toContain("Nothing matches “zebra”. Try a word from the title or the address.");
  stopSearching();
  expect(live.closed()).toBeNull();
  stop();
});

test.each(["database.open", "tabs.query"] as const)(
  "a read that fails at %s can be tried again",
  async (call) => {
    pretend = pretendChrome();
    answerLooks();
    const store = await openStore();
    await store.write({ put: [openTab("a", "Orders"), closedTab("b", "Invoices")] });
    await pretend.settle();
    pretend.fail(call);
    const live = createLiveTabs();
    const stop = live.subscribe(() => {});
    await pretend.settle();

    const failed = live.view();
    expect(failed.status).toBe("failed");
    if (failed.status !== "failed") return;
    failed.retry();
    await pretend.settle();

    expect(titles(live)).toEqual(["Orders"]);
    expect(live.view()).toMatchObject({ closedCount: 1 });
    stop();
  },
);

test("a read Chrome never answers ends as failed, and can be tried again", async () => {
  pretend = pretendChrome();
  answerLooks();
  await (await openStore()).write({ put: [openTab("a", "Orders")] });
  await pretend.settle();
  const spy = vi
    .spyOn(tabs, "currentTabId")
    .mockImplementationOnce(() => new Promise<never>(() => {}));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const live = createLiveTabs();
  const stop = live.subscribe(() => {});

  await vi.advanceTimersByTimeAsync(5_000);
  vi.useRealTimers();
  const failed = live.view();
  expect(failed.status).toBe("failed");
  if (failed.status !== "failed") return;
  failed.retry();
  await pretend.settle();

  expect(titles(live)).toEqual(["Orders"]);
  spy.mockRestore();
  stop();
});

describe("recovering from a failed read", () => {
  test("Try again opens a new connection when the first one has closed", async () => {
    pretend = pretendChrome();
    answerLooks();
    await (await openStore()).write({ put: [openTab("a", "Orders")] });
    await pretend.settle();
    const open = indexedDB.open.bind(indexedDB);
    const spy = vi.spyOn(indexedDB, "open").mockImplementationOnce((name, version) => {
      const request = open(name, version);
      request.addEventListener("success", () => request.result.close());
      return request;
    });
    const live = createLiveTabs();
    const stop = live.subscribe(() => {});
    await pretend.settle();

    const failed = live.view();
    expect(failed.status).toBe("failed");
    if (failed.status !== "failed") return;
    failed.retry();
    await pretend.settle();

    expect(titles(live)).toEqual(["Orders"]);
    spy.mockRestore();
    stop();
  });

  test("with nothing recorded and no answer from the background code, the read fails", async () => {
    pretend = pretendChrome();
    const live = createLiveTabs();
    const stop = live.subscribe(() => {});
    await pretend.settle();

    expect(titles(live)).toBe("failed");
    stop();
  });

  test("tabs that couldn't be recorded show as failed, and Try again records them", async () => {
    pretend = pretendChrome({
      windows: [[{ url: "https://acme.example/orders", title: "Orders" }]],
    });
    // One for the comparison made at start, and one for the popup's own request.
    pretend.fail("save");
    pretend.fail("save");
    await pretend.start(startBackground);
    const live = createLiveTabs();
    const stop = live.subscribe(() => {});
    await pretend.settle();

    const failed = live.view();
    expect(failed.status).toBe("failed");
    if (failed.status !== "failed") return;
    failed.retry();
    await pretend.settle();

    expect(titles(live)).toEqual(["Orders"]);
    stop();
  });
});

test("Try again brings the closed list after its first read fails", async () => {
  pretend = pretendChrome();
  answerLooks();
  await (await openStore()).write({ put: [openTab("a", "Orders"), closedTab("b", "Invoices")] });
  await pretend.settle();
  const open = indexedDB.open.bind(indexedDB);
  let connection: IDBDatabase | undefined;
  const spy = vi.spyOn(indexedDB, "open").mockImplementation((name, version) => {
    const request = open(name, version);
    request.addEventListener("success", () => (connection = request.result));
    return request;
  });
  const live = createLiveTabs();
  const stop = live.subscribe(() => {});
  await pretend.settle();
  expect(titles(live)).toEqual(["Orders"]);

  connection?.close();
  const stopClosed = live.subscribeClosed(() => {});
  await pretend.settle();
  const failed = live.view();
  expect(failed.status).toBe("failed");
  expect(live.closed()).toBeNull();
  if (failed.status !== "failed") return;
  failed.retry();
  await pretend.settle();

  expect(live.closed()?.map((tab) => tab.title)).toEqual(["Invoices"]);
  spy.mockRestore();
  stopClosed();
  stop();
});

test("an optional closed list that can't be read leaves the view, and is read again", async () => {
  pretend = pretendChrome();
  answerLooks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await (await openStore()).write({ put: [openTab("a", "Orders"), closedTab("b", "Invoices")] });
  await pretend.settle();
  const open = indexedDB.open.bind(indexedDB);
  let connection: IDBDatabase | undefined;
  const spy = vi.spyOn(indexedDB, "open").mockImplementation((name, version) => {
    const request = open(name, version);
    request.addEventListener("success", () => (connection = request.result));
    return request;
  });
  const live = createLiveTabs();
  const stop = live.subscribe(() => {});
  await pretend.settle();

  connection?.close();
  const stopClosed = live.subscribeOptionalClosed(() => {});
  await pretend.settle();

  expect(titles(live)).toEqual(["Orders"]);
  expect(live.closed()?.map((tab) => tab.title)).toEqual(["Invoices"]);
  spy.mockRestore();
  stopClosed();
  stop();
});

test("a failed look shows the failed view, though older records exist", async () => {
  pretend = pretendChrome();
  await (await openStore()).write({ put: [openTab("a", "Old name")] });
  onAsk(async () => ({ ok: false, problem: "not-saved" }));
  const live = createLiveTabs();
  const stop = live.subscribe(() => {});
  await pretend.settle();

  expect(titles(live)).toBe("failed");
  stop();
});

test("a refresh that fails once is read again", async () => {
  pretend = pretendChrome();
  const store = await openStore();
  await store.write({ put: [openTab("a", "Old name")] });
  answerLooks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const live = createLiveTabs();
  const stop = live.subscribe(() => {});
  await pretend.settle();
  vi.spyOn(tabs, "currentTabId").mockRejectedValueOnce(new Error("Chrome refused."));

  await store.write({ put: [openTab("a", "New name")] });
  await pretend.settle();

  expect(titles(live)).toEqual(["New name"]);
  stop();
});

test("what pages read has the snoozed tabs, soonest first", async () => {
  pretend = pretendChrome();
  answerLooks();
  const snoozed = (key: string, until: number): SnoozedTab => ({
    ...common,
    key,
    title: key,
    url: `https://acme.example/${key}`,
    state: "snoozed",
    snoozedAt: 2,
    until,
  });
  const later = snoozed("later", 9000);
  const sooner = snoozed("sooner", 5000);
  const store = await openStore();
  await store.write({ put: [later] });
  await pretend.settle();
  const live = createLiveTabs();
  const stop = live.subscribe(() => {});
  await pretend.settle();
  expect(live.view()).toMatchObject({ status: "ready", snoozed: [later] });

  await store.write({ put: [sooner] });
  await pretend.settle();

  expect(live.view()).toMatchObject({ status: "ready", snoozed: [sooner, later] });
  stop();
});
