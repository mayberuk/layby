import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { openStore } from "../chrome/store";
import * as chromeTabs from "../chrome/tabs";
import { goToTab, type LiveTab, onTabChange, type Refusal, setPinned } from "../chrome/tabs";
import { type PretendChrome, type PretendTab, pretendChrome } from "../testing/pretend-chrome";
import { closeTabs, type MayClose, noticeStaying } from "./close";
import { createKeeper, type Keeper } from "./keeper";
import type { Leaving, OpenTab } from "./saved-tab";

const NOON = Date.UTC(2026, 11, 29, 12);
const HOUR = 60 * 60_000;
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const FORM = "https://form.example/";

const UNUSED: Leaving = { to: "closed", why: { kind: "unused", ms: 5 * HOUR }, closedAt: NOON - 7 };

const always: MayClose = () => true;
const unlessPinnedOrCurrent: MayClose = (_, live) => !live.pinned && !live.active;

let pretend: PretendChrome;
let making: Promise<Keeper>;

afterEach(() => {
  vi.restoreAllMocks();
  pretend.remove();
});

function background(): void {
  const own = createKeeper().then(noticeStaying);
  making = own;
  const compare = async () => {
    const keeper = await own;
    await keeper.inTurn(() => keeper.sync());
  };
  onTabChange(() => void compare());
  void compare();
}

const startAgain = () => pretend.start(background);

async function begin(...tabs: (PretendTab | string)[]): Promise<void> {
  const windows = [tabs.map((tab) => (typeof tab === "string" ? { url: tab } : tab))];
  pretend = pretendChrome({ now: NOON, windows });
  await startAgain();
}

function idOf(url: string): number {
  const found = pretend.tabs().find((tab) => tab.url === url);
  if (!found) throw new Error(`No tab shows ${url}.`);
  return found.tabId;
}

async function openRecord(url: string): Promise<OpenTab> {
  const store = await openStore();
  const [record, ...more] = (await store.open()).filter((tab) => tab.url === url);
  if (!record || more.length > 0) throw new Error(`Expected one open record for ${url}.`);
  return record;
}

/** Every address with where it is, so that a tab in both lists or in neither shows up. */
async function listed(): Promise<string[]> {
  const store = await openStore();
  const [open, closed] = [await store.open(), await store.closed()];
  return [
    ...open.map((tab) => `${tab.url} open`),
    ...closed.map((tab) => `${tab.url} ${tab.why.kind}`),
  ].sort();
}

/** Asks the background code to close these. Its answer never comes if that code stops first. */
async function closing(
  urls: string[],
  mayClose: MayClose = always,
  onAnswer?: (key: string, refused: Refusal | null) => void,
  how?: "ask" | "quietly",
) {
  const tabs = await Promise.all(
    urls.map(async (url) => ({ key: (await openRecord(url)).key, leaving: UNUSED })),
  );
  const keeper = await making;
  return { answer: keeper.inTurn(() => closeTabs(keeper, tabs, mayClose, onAnswer, how)) };
}

async function close(...wanted: Parameters<typeof closing>) {
  return (await closing(...wanted)).answer;
}

/** Does something once `leaving` is saved, and before Chrome is asked about its tabs again. */
async function onceSaved(act: () => Promise<unknown>): Promise<void> {
  const { store } = await making;
  const write = store.write.bind(store);
  vi.spyOn(store, "write").mockImplementationOnce(async (change) => {
    await write(change);
    await act();
  });
}

describe("closing a tab", () => {
  test("lists it once, with the reason and time it was given", async () => {
    await begin(ACME, { url: BIRCH, title: "Birch" });
    const { key, openedAt } = await openRecord(BIRCH);
    expect(await close([BIRCH])).toEqual({ closing: [key], stayed: [] });
    await pretend.settle();

    expect(pretend.tabs().map((tab) => tab.url)).toEqual([ACME]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
    const [closed] = await (await openStore()).closed();
    expect(closed).toMatchObject({
      key,
      openedAt,
      title: "Birch",
      why: { kind: "unused", ms: 5 * HOUR },
      closedAt: NOON - 7,
    });
  });

  test("can send it away until a time instead", async () => {
    await begin(ACME, BIRCH);
    const { key } = await openRecord(BIRCH);
    const keeper = await making;
    const leaving: Leaving = { to: "snoozed", until: NOON + HOUR };
    await keeper.inTurn(() => closeTabs(keeper, [{ key, leaving }], always));
    expect(await listed()).toEqual([`${ACME} open`]);
    expect(await keeper.store.get([key])).toMatchObject([
      { state: "snoozed", snoozedAt: NOON, until: NOON + HOUR },
    ]);
  });

  test("asks about the record and the tab as they are now, with every other tab", async () => {
    await begin(ACME, BIRCH, CEDAR);
    const { key } = await openRecord(BIRCH);
    const asked: unknown[] = [];
    const urls = (tabs: LiveTab[]) => tabs.map((tab) => tab.url);
    await close([BIRCH], (tab, live, all, now) => {
      asked.push([tab.key, live.tabId, urls(all), now]);
      return false;
    });
    expect(asked).toEqual([[key, idOf(BIRCH), [ACME, BIRCH, CEDAR], NOON]]);
  });
});

test("a confirmed move of the last tab is listed even with no window left", async () => {
  await begin(ACME);
  const keeper = await making;
  const { key } = await openRecord(ACME);
  const why = { kind: "moved", to: "home", name: "Home" } as const;
  const leaving: Leaving = { to: "closed", why, closedAt: NOON };
  const result = await keeper.inTurn(() => closeTabs(keeper, [{ key, leaving }], always));
  await pretend.settle();
  expect(result).toEqual({ closing: [key], stayed: [] });
  expect(pretend.tabs()).toEqual([]);
  expect(await listed()).toEqual([`${ACME} moved`]);
  expect(await keeper.store.closed()).toMatchObject([{ key, why, closedAt: NOON }]);
});

test("a failed save closes nothing, and passes on the error", async () => {
  await begin(ACME, BIRCH);
  pretend.fail("save", "The disk is full.");
  await expect(close([BIRCH])).rejects.toThrow("The disk is full.");
  await pretend.settle();
  expect(pretend.tabs().map((tab) => tab.url)).toEqual([ACME, BIRCH]);
  expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
  expect((await openRecord(BIRCH)).leaving).toBeNull();
});

test("a failed save gives the caller the database's own error", async () => {
  await begin(ACME, BIRCH);
  pretend.fail("save", "The disk is full.");
  const error: unknown = await close([BIRCH]).catch((thrown: unknown) => thrown);
  expect(error).toBeInstanceOf(DOMException);
  expect(error).toMatchObject({ name: "QuotaExceededError", message: "The disk is full." });
});

describe("when the background code stops", () => {
  test.each([
    ["save", "after"],
    ["tabs.remove", "before"],
  ] as const)("at %s (%s), a tab still there is open once", async (call, when) => {
    await begin(ACME, BIRCH);
    pretend.stopAt(call, when);
    await closing([BIRCH]);
    await pretend.settle();
    expect((await openRecord(BIRCH)).leaving).toEqual(UNUSED);

    await startAgain();
    expect(pretend.tabs().map((tab) => tab.url)).toEqual([ACME, BIRCH]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    expect((await openRecord(BIRCH)).leaving).toBeNull();
  });

  test("just after closing, the tab is listed once with its reason", async () => {
    await begin(ACME, BIRCH);
    pretend.stopAt("tabs.remove", "after");
    await closing([BIRCH]);
    await pretend.settle();
    await startAgain();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
  });

  test("while a page asks, the tab is open once", async () => {
    await begin(ACME, FORM);
    pretend.asksBeforeLeaving(idOf(FORM));
    await close([FORM]);
    await startAgain();
    expect(await listed()).toEqual([`${ACME} open`, `${FORM} open`]);
    expect((await openRecord(FORM)).leaving).toBeNull();
  });
});

test("a tab that goes in the middle of a comparison keeps its reason", async () => {
  await begin(ACME, FORM);
  const tabId = idOf(FORM);
  pretend.asksBeforeLeaving(tabId);
  await close([FORM]);
  const keeper = await making;
  const away = keeper.store.away.bind(keeper.store);
  vi.spyOn(keeper.store, "away").mockImplementationOnce(async (urls) => {
    await pretend.answerLeaving(tabId, true);
    return away(urls);
  });
  await keeper.inTurn(() => keeper.sync());
  await pretend.settle();
  expect(await listed()).toEqual([`${ACME} open`, `${FORM} unused`]);
});

describe("a tab that may no longer close when checked again", () => {
  test.each([
    ["pinned", () => setPinned(idOf(BIRCH), true)],
    ["current", () => pretend.person.go(idOf(BIRCH))],
  ])("because it became %s stays open, and the others close", async (_, change) => {
    await begin(ACME, BIRCH, CEDAR);
    const [birch, cedar] = [await openRecord(BIRCH), await openRecord(CEDAR)];
    await onceSaved(change);
    expect(await close([BIRCH, CEDAR], unlessPinnedOrCurrent)).toEqual({
      closing: [cedar.key],
      stayed: [birch.key],
    });
    await pretend.settle();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${CEDAR} unused`]);
    expect((await openRecord(BIRCH)).leaving).toBeNull();
  });
});

describe("a tab that is already gone", () => {
  test("before the second look is listed once", async () => {
    await begin(ACME, BIRCH);
    const { key } = await openRecord(BIRCH);
    const id = idOf(BIRCH);
    await onceSaved(() => pretend.person.close(id));
    expect(await close([BIRCH])).toEqual({ closing: [key], stayed: [] });
    await pretend.settle();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
  });

  test("after the second look is listed once", async () => {
    await begin(ACME, BIRCH);
    const { key } = await openRecord(BIRCH);
    const id = idOf(BIRCH);
    const answers: unknown[] = [];
    const mayClose: MayClose = () => {
      void pretend.person.close(id);
      return true;
    };
    const answer = await close([BIRCH], mayClose, (...heard) => answers.push(heard));
    expect(answer).toEqual({ closing: [key], stayed: [] });
    await pretend.settle();
    expect(answers).toEqual([[key, null]]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
  });

  test("before any of it keeps the reason it already has", async () => {
    await begin(ACME, BIRCH);
    const { key } = await openRecord(BIRCH);
    await pretend.person.close(idOf(BIRCH));
    const keeper = await making;
    const tabs = [{ key, leaving: UNUSED }];
    expect(await keeper.inTurn(() => closeTabs(keeper, tabs, always))).toEqual({
      closing: [],
      stayed: [],
    });
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} person`]);
  });
});

test("a tab Chrome won't close during a drag stays open, and can close later", async () => {
  await begin(ACME, BIRCH);
  const { key } = await openRecord(BIRCH);
  const answers: unknown[] = [];
  pretend.drag(true);
  const refused = await close([BIRCH], always, (...heard) => answers.push(heard));
  expect(refused).toEqual({ closing: [], stayed: [key] });
  expect(answers).toEqual([[key, "dragging"]]);
  expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
  expect((await openRecord(BIRCH)).leaving).toBeNull();

  pretend.drag(false);
  expect(await close([BIRCH])).toEqual({ closing: [key], stayed: [] });
  await pretend.settle();
  expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
});

describe("a page that asks before leaving", () => {
  async function askToLeave(): Promise<void> {
    await begin(ACME, FORM);
    const { key } = await openRecord(FORM);
    pretend.asksBeforeLeaving(idOf(FORM));
    expect(await close([FORM])).toEqual({ closing: [key], stayed: [] });
    await pretend.settle();
  }

  test("doesn't hold up other tabs, and is listed once when the person leaves", async () => {
    await askToLeave();
    await pretend.person.open(BIRCH, { active: false });
    await pretend.person.close(idOf(ACME));
    expect(await listed()).toEqual([`${ACME} person`, `${BIRCH} open`, `${FORM} open`]);
    expect((await openRecord(FORM)).leaving).toEqual(UNUSED);

    await pretend.answerLeaving(idOf(FORM), true);
    expect(await listed()).toEqual([`${ACME} person`, `${BIRCH} open`, `${FORM} unused`]);
    expect((await (await openStore()).closed()).find((tab) => tab.url === FORM)?.closedAt).toBe(
      NOON - 7,
    );
  });

  test.each([
    ["goes to another tab", FORM, () => pretend.person.go(idOf(ACME))],
    ["goes to another page", CEDAR, () => pretend.person.navigate(idOf(FORM), CEDAR)],
  ])("stays open once the person stays and %s", async (_, url, carryOn) => {
    await askToLeave();
    await pretend.answerLeaving(idOf(FORM), false);
    await carryOn();
    expect(await listed()).toEqual([`${ACME} open`, `${url} open`]);
    expect((await openRecord(url)).leaving).toBeNull();

    await pretend.person.close(idOf(url));
    await pretend.answerLeaving(idOf(url), true);
    expect(await listed()).toEqual([`${ACME} open`, `${url} person`]);
  });

  test.each(["ask", "quietly"] as const)(
    "isn't closed by a second try (%s) while its question may be showing",
    async (how) => {
      await askToLeave();
      const { key } = await openRecord(FORM);
      expect(await close([FORM], always, undefined, how)).toEqual({ closing: [], stayed: [key] });
      await pretend.settle();
      expect(await listed()).toEqual([`${ACME} open`, `${FORM} open`]);

      await pretend.answerLeaving(idOf(FORM), true);
      expect(await listed()).toEqual([`${ACME} open`, `${FORM} unused`]);
    },
  );

  test("can be asked again after the person stays and goes elsewhere", async () => {
    await askToLeave();
    await pretend.answerLeaving(idOf(FORM), false);
    await pretend.person.go(idOf(ACME));
    await close([FORM]);
    await pretend.answerLeaving(idOf(FORM), true);
    expect(await listed()).toEqual([`${ACME} open`, `${FORM} unused`]);
  });

  test("stops leaving when it's asked again but may no longer close", async () => {
    await askToLeave();
    await pretend.answerLeaving(idOf(FORM), false);
    await pretend.person.go(idOf(ACME));
    await pretend.person.go(idOf(FORM));
    const { key } = await openRecord(FORM);
    expect(await close([FORM], unlessPinnedOrCurrent)).toEqual({ closing: [], stayed: [key] });
    expect((await openRecord(FORM)).leaving).toBeNull();
  });

  test("goes on leaving while it waits behind another that asks", async () => {
    await begin(ACME, FORM, CEDAR);
    const [form, cedar] = [idOf(FORM), idOf(CEDAR)];
    pretend.asksBeforeLeaving(form);
    pretend.asksBeforeLeaving(cedar);
    await close([FORM, CEDAR]);
    await pretend.person.open(BIRCH, { active: false });
    await pretend.answerLeaving(cedar, true);
    await pretend.answerLeaving(form, true);
    expect(await listed()).toEqual([
      `${ACME} open`,
      `${BIRCH} open`,
      `${CEDAR} unused`,
      `${FORM} unused`,
    ]);
  });
});

describe("closing quietly", () => {
  const quietly = (urls: string[], mayClose = always, onAnswer?: Parameters<typeof close>[2]) =>
    close(urls, mayClose, onAnswer, "quietly");
  const urls = () => pretend.tabs().map((tab) => tab.url);
  const front = () =>
    pretend
      .tabs()
      .filter((tab) => tab.active)
      .map((tab) => tab.url);

  /** Does something straight after Chrome unloads the `nth` tab, or before it's asked to. */
  function atUnload(when: "before" | "after", act: () => unknown, nth = 1): void {
    const real = chromeTabs.unloadTab;
    let calls = 0;
    vi.spyOn(chromeTabs, "unloadTab").mockImplementation(async (tabId) => {
      const isNow = ++calls === nth;
      if (isNow && when === "before") await act();
      const unloaded = await real(tabId);
      if (isNow && when === "after") await act();
      return unloaded;
    });
  }

  test("closes a page that asks without a question, and leaves the same tab in front", async () => {
    await begin(ACME, FORM, BIRCH);
    const { key } = await openRecord(FORM);
    pretend.asksBeforeLeaving(idOf(FORM));
    const inFront: string[][] = [];
    onTabChange(() => void inFront.push(front()));
    const answers: unknown[] = [];
    const answer = await quietly([FORM], always, (...heard) => answers.push(heard));
    expect(answer).toEqual({ closing: [key], stayed: [] });
    await pretend.settle();
    expect(answers).toEqual([[key, null]]);
    expect(urls()).toEqual([ACME, BIRCH]);
    expect(new Set(inFront.flat())).toEqual(new Set([ACME]));
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${FORM} unused`]);
    const [closed] = await (await openStore()).closed();
    expect(closed).toMatchObject({
      key,
      why: { kind: "unused", ms: 5 * HOUR },
      closedAt: NOON - 7,
    });
  });

  test("leaves a tab open that Chrome won't unload, and notes to wait an hour", async () => {
    await begin(ACME, BIRCH, CEDAR);
    const [birch, cedar] = [await openRecord(BIRCH), await openRecord(CEDAR)];
    pretend.fail("tabs.discard");
    expect(await quietly([BIRCH, CEDAR])).toEqual({ closing: [cedar.key], stayed: [birch.key] });
    expect(urls()).toEqual([ACME, BIRCH]);
    expect(await openRecord(BIRCH)).toMatchObject({ leaving: null, notBefore: NOON + HOUR });
  });

  describe.each(["the save", "unloading"])("a tab that changes just after %s", (moment) => {
    const then = async (act: () => Promise<unknown>) =>
      moment === "unloading" ? atUnload("after", act) : onceSaved(act);
    const unlessInUse: MayClose = (_, live) => !live.pinned && !live.active && !live.audible;

    test.each([
      ["pinned", () => setPinned(idOf(BIRCH), true)],
      ["current", () => goToTab(idOf(BIRCH))],
      ["audible", async () => void pretend.person.sound(idOf(BIRCH), true)],
    ])("because it became %s stays open, and the others close", async (_, change) => {
      await begin(ACME, BIRCH, CEDAR);
      const [birch, cedar] = [await openRecord(BIRCH), await openRecord(CEDAR)];
      await then(change);
      expect(await quietly([BIRCH, CEDAR], unlessInUse)).toEqual({
        closing: [cedar.key],
        stayed: [birch.key],
      });
      await pretend.settle();
      expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${CEDAR} unused`]);
      expect((await openRecord(BIRCH)).leaving).toBeNull();
    });

    test("because the person closed it is listed once", async () => {
      await begin(ACME, BIRCH, CEDAR);
      const [birch, cedar] = [await openRecord(BIRCH), await openRecord(CEDAR)];
      await then(async () => void pretend.person.close(idOf(BIRCH)));
      expect(await quietly([BIRCH, CEDAR])).toEqual({
        closing: [birch.key, cedar.key],
        stayed: [],
      });
      await pretend.settle();
      expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`, `${CEDAR} unused`]);
    });
  });

  test.each([
    ["save", "after", 1],
    ["tabs.discard", "before", 1],
    ["tabs.discard", "after", 1],
    ["tabs.discard", "after", 2],
    ["tabs.remove", "before", 1],
    ["tabs.remove", "after", 1],
  ] as const)(
    "when the code stops at %s (%s), for tab %d, each tab is open or listed, once",
    async (call, when, nth) => {
      const dell = "https://dell.example/";
      await begin(ACME, BIRCH, CEDAR, dell);
      if (nth === 1) pretend.stopAt(call, when);
      else atUnload("before", () => pretend.stopAt(call, when), nth);
      await closing([BIRCH, CEDAR], always, undefined, "quietly");
      await pretend.settle();
      const left = urls();
      await startAgain();
      expect(urls()).toEqual(left);
      const isGone = (url: string) => !left.includes(url);
      expect([BIRCH, CEDAR].filter(isGone)).toEqual(
        nth === 2 || (call === "tabs.remove" && when === "after") ? [BIRCH] : [],
      );
      expect(await listed()).toEqual(
        [ACME, BIRCH, CEDAR, dell].map((url) => `${url} ${isGone(url) ? "unused" : "open"}`),
      );
      for (const url of left) expect((await openRecord(url)).leaving).toBeNull();
    },
  );

  test("a failed save leaves that tab open, and passes on the error", async () => {
    await begin(ACME, BIRCH);
    pretend.fail("save", "The disk is full.");
    await expect(quietly([BIRCH])).rejects.toThrow("The disk is full.");
    await pretend.settle();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);

    await quietly([BIRCH]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
  });

  test("a tab Chrome won't close once it's unloaded stays open, and can close later", async () => {
    await begin(ACME, BIRCH);
    const { key } = await openRecord(BIRCH);
    const answers: unknown[] = [];
    pretend.fail("tabs.remove", "Tabs cannot be edited right now (user may be dragging a tab).");
    const refused = await quietly([BIRCH], always, (...heard) => answers.push(heard));
    expect(refused).toEqual({ closing: [], stayed: [key] });
    expect(answers).toEqual([[key, "dragging"]]);
    expect(await openRecord(BIRCH)).toMatchObject({ leaving: null, notBefore: null });

    expect(await quietly([BIRCH])).toEqual({ closing: [key], stayed: [] });
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
  });
});
