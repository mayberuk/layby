import { newShared, type Rule } from "@layby/shared";
import type { Expected, FromHelper, OtherProfile, Result, ToHelper } from "@layby/shared/protocol";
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
import { loadSettings, saveSettings } from "../../chrome/settings";
import * as stores from "../../chrome/store";
import { currentWindowId, unloadTab } from "../../chrome/tabs";
import background from "../../entrypoints/background";
import type { SavedTab } from "../../tabs/saved-tab";
import { type PretendChrome, type PretendTab, pretendChrome } from "../../testing/pretend-chrome";

const NOON = Date.UTC(2026, 11, 29, 12);
const MINUTE = 60_000;
/** Layby asks nothing for this long after Chrome starts. */
const STARTING = 10_000;
const ACME = "https://acme.example/report";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/signed-in";
const HERE = "8f99b72f-9218-42bf-9876-cb7579adb5a9";
const HOME = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";
const FREELANCE = "b1a62452-89df-4450-843c-4e4f82a57864";
const home: OtherProfile = { id: HOME, name: "Home", here: true };
const freelance: OtherProfile = { id: FREELANCE, name: "Freelance", here: false };

const rule = (site: string, then: Rule["then"]): Rule => ({
  id: site,
  when: "link",
  any: false,
  conditions: [{ look: "site", value: site }],
  then,
});
const acmeGoesHome = rule("acme.example", { profile: HOME });

const { openStore } = stores;
let pretend: PretendChrome;
let logged: MockInstance<typeof console.error>;
/** What to do just before a record like this is next saved. */
let beforeSaving: { a: (tab: SavedTab) => boolean; act: () => void } | null;

beforeEach(() => {
  beforeSaving = null;
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(stores, "openStore").mockImplementation(async () => {
    const store = await openStore();
    return {
      ...store,
      write(change) {
        if (beforeSaving && change.put?.some(beforeSaving.a)) {
          const { act } = beforeSaving;
          beforeSaving = null;
          act();
        }
        return store.write(change);
      },
    };
  });
});
afterEach(() => {
  pretend.remove();
  const unexpected = [...logged.mock.calls];
  vi.restoreAllMocks();
  expect(unexpected).toEqual([]);
  expect(beforeSaving).toBeNull();
});

function expectLogged(...texts: string[]): void {
  expect(logged.mock.calls.map(([text]) => text)).toEqual(texts);
  logged.mockClear();
}

const start = () => pretend.start(() => background.main());

async function begin({
  rules = [acmeGoesHome],
  linksOn = true,
  helper = "here" as Parameters<PretendChrome["helper"]["is"]>[0],
  tabs = [{ url: BIRCH }] as PretendTab[],
} = {}): Promise<void> {
  pretend = pretendChrome({ now: NOON, windows: [tabs] });
  pretend.helper.is(helper);
  const shared = { ...newShared(), changedAt: 1, members: [HERE], rules };
  await saveSettings({ version: 1, installedAt: NOON, profileId: HERE, linksOn, shared });
  await start();
}

const welcome = (others = [home], expected: Expected[] = []) =>
  pretend.helper.say({
    type: "welcome",
    protocol: 1,
    others,
    shared: null,
    expect: expected,
  });
/** Begins with the helper answering. */
async function connect(how: Parameters<typeof begin>[0] = {}, others = [home]): Promise<void> {
  await begin(how);
  await welcome(others);
}
/** The same, once Chrome has been running long enough for Layby to ask. */
async function connectEarlier(...how: Parameters<typeof connect>): Promise<void> {
  await connect(...how);
  await pretend.tick(STARTING);
}

type Message<Type extends ToHelper["type"]> = Extract<ToHelper, { type: Type }>;
const said = <Type extends ToHelper["type"]>(type: Type) =>
  pretend.helper.received().filter((message): message is Message<Type> => message.type === type);
const asked = () => said("open").map(({ to, url }) => [to, url]);
const answer = (result: Result, place = 0) =>
  pretend.helper.say({ type: "answer", requestId: said("open")[place]!.requestId, result });

const urls = () => pretend.tabs().map(({ url }) => url);
const open = async () => (await openStore()).open();
const closed = async () => (await openStore()).closed();
const recordOf = async (url: string) => (await open()).find((tab) => tab.url === url);
/** What the records say about every tab with this address, open or closed. */
async function records(url: string) {
  const all = [...(await open()), ...(await closed())].filter((tab) => tab.url === url);
  return all.map((tab) => {
    if (tab.state !== "open") return { state: tab.state, why: "why" in tab ? tab.why : undefined };
    const { state, fromApp, arrival, sending, question } = tab;
    return { state, fromApp, arrival, sending, question };
  });
}
const left = { state: "open", fromApp: true, arrival: undefined, sending: undefined };
const moved = { state: "closed", why: { kind: "moved", to: HOME, name: "Home" } };
const duplicate = { state: "closed", why: { kind: "duplicate" } };

/** Makes Layby look at its tabs again. */
async function lookAgain(): Promise<void> {
  await ask({ do: "look" });
  await pretend.settle();
  await pretend.person.go(pretend.tabs()[0]!.tabId);
}

describe("with a profile for other links", () => {
  const chooses = async (otherLink: string) => {
    const settings = await loadSettings(NOON);
    await saveSettings({ ...settings, shared: { ...settings.shared, otherLink } });
  };

  test("a link no rule covers goes there, and nothing is asked here", async () => {
    await begin({ rules: [] });
    await chooses(HOME);
    await welcome();
    await pretend.tick(STARTING);
    await pretend.person.fromApp(BIRCH + "news");
    expect(said("open")).toMatchObject([{ to: HOME, url: BIRCH + "news", reason: "rule" }]);
    await answer("done");
    expect(urls()).toEqual([BIRCH]);
    expect(pretend.cards()).toEqual([]);
  });

  test("a link stays, unasked, when the other profile can't take it", async () => {
    await begin({ rules: [] });
    await chooses(HOME);
    await welcome();
    await pretend.tick(STARTING);
    await pretend.person.fromApp(ACME);
    await answer("refused");
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await records(ACME)).toEqual([left]);
  });
});

describe("a link whose rule names another profile", () => {
  test("opens there, and closes here only once that profile has it", async () => {
    await connect();
    await pretend.person.fromApp(ACME);
    expect(said("open")).toEqual([
      { type: "open", requestId: expect.any(String), to: HOME, url: ACME, reason: "rule" },
    ]);
    await pretend.tick(MINUTE - 1);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await records(ACME)).toEqual([{ ...left, sending: { to: HOME, at: NOON } }]);

    await answer("done");
    expect(urls()).toEqual([BIRCH]);
    expect(await records(ACME)).toEqual([moved]);

    await lookAgain();
    expect(asked()).toEqual([[HOME, ACME]]);
    expect(urls()).toEqual([BIRCH]);
    expect(await records(ACME)).toEqual([moved]);
  });

  test.each([
    ["a sign-in page on the same site", "https://acme.example/sign-in"],
    ["another site", CEDAR],
  ])("is sent as the address that was clicked when it led to %s", async (_, leadsTo) => {
    await connect();
    await pretend.person.fromApp(ACME, { leadsTo });
    expect(asked()).toEqual([[HOME, ACME]]);
    await answer("done");
    expect(urls()).toEqual([BIRCH]);
  });

  test("starts a profile that isn't open", async () => {
    await connect({}, [{ ...home, here: false }]);
    await pretend.person.fromApp(ACME);
    expect(asked()).toEqual([[HOME, ACME]]);
  });

  test("goes to its own profile when two arrive together", async () => {
    await begin({ rules: [acmeGoesHome, rule("cedar.example", { profile: FREELANCE })] });
    await pretend.person.fromApp(ACME);
    await pretend.person.fromApp(CEDAR);
    await welcome([freelance, home]);
    expect(asked()).toEqual([
      [HOME, ACME],
      [FREELANCE, CEDAR],
    ]);
    await answer("done", 1);
    expect(urls()).toEqual([BIRCH, ACME]);
    await answer("done", 0);
    expect(urls()).toEqual([BIRCH]);
  });
});

describe("a link stays where it landed", () => {
  test.each<Result>(["refused", "no-such-profile", "cannot-start", "no-answer"])(
    "when the answer is %s, and isn't sent again",
    async (result) => {
      await connect();
      await pretend.person.fromApp(ACME);
      await answer(result);
      await lookAgain();
      expect(asked()).toEqual([[HOME, ACME]]);
      expect(urls()).toEqual([BIRCH, ACME]);
      expect(await records(ACME)).toEqual([left]);
    },
  );

  test("when the helper stops before answering, and isn't sent again when it's back", async () => {
    await connect();
    await pretend.person.fromApp(ACME);
    await pretend.helper.end();
    await pretend.tick(MINUTE);
    expect(said("hello")).toHaveLength(2);
    await welcome();
    expect(asked()).toEqual([[HOME, ACME]]);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await records(ACME)).toEqual([left]);
  });

  test.each(["not-installed", "not-allowed"] as const)("when the helper is %s", async (helper) => {
    await begin({ helper });
    await pretend.person.fromApp(ACME);
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await records(ACME)).toEqual([left]);
  });

  test("when the helper is another version", async () => {
    await begin();
    await pretend.person.fromApp(ACME);
    await pretend.helper.say({ type: "wrong-version", protocol: 0 });
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await records(ACME)).toEqual([left]);
  });

  test.each([
    ["this profile", HERE],
    ["a profile that's gone", FREELANCE],
  ])("when its rule names %s", async (_, profile) => {
    await connect({ rules: [rule("acme.example", { profile })] });
    await pretend.person.fromApp(ACME);
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await records(ACME)).toEqual([left]);
  });

  test("when no rule matches, and a rule made later doesn't move it", async () => {
    await connect({ rules: [] });
    await pretend.person.fromApp(ACME);
    await ask({ do: "edit", edit: { type: "save-rule", rule: acmeGoesHome } });
    await pretend.settle();
    expect(said("share")).toHaveLength(1);
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
  });

  // The pretend Chrome gives a page its address as a title, so both would match if titles counted.
  test.each([
    ["title", "report"],
    ["title-regex", "acme"],
  ] as const)("at once when its rule has a %s condition", async (look, value) => {
    const titleRule: Rule = {
      ...rule("title", { profile: HOME }),
      conditions: [{ look, value }],
    };
    await connect({ rules: [titleRule] });
    await pretend.person.fromApp(ACME);
    expect(await records(ACME)).toEqual([left]);
    await pretend.tick(MINUTE);
    await lookAgain();
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
  });

  test("when the person opens another page in its tab after the decision", async () => {
    await connect();
    beforeSaving = {
      a: (tab) => tab.url === ACME && tab.fromApp,
      act: () => void pretend.person.navigate(pretend.tabs()[1]!.tabId, CEDAR),
    };
    await pretend.person.fromApp(ACME);
    await lookAgain();
    expect(urls()).toEqual([BIRCH, CEDAR]);
    expect(asked()).toEqual([]);
  });

  test("and there the other actions of its rule apply", async () => {
    await begin({
      rules: [rule("acme.example", { profile: HOME, pin: true })],
      helper: "not-installed",
    });
    await pretend.person.fromApp(ACME);
    expect(pretend.tabs().map(({ url, pinned }) => [url, pinned])).toEqual([
      [ACME, true],
      [BIRCH, false],
    ]);
  });
});

describe("a page the person opened in Chrome never moves", () => {
  const first = () => pretend.tabs()[0]!.tabId;
  test.each<[string, () => Promise<unknown>]>([
    ["a typed address", () => pretend.person.open(ACME)],
    ["a bookmark", () => pretend.person.bookmark(first(), ACME)],
    ["a link in a page", () => pretend.person.link(first(), ACME)],
  ])("%s", async (_, act) => {
    await connect();
    await act();
    await lookAgain();
    expect(said("open")).toEqual([]);
    expect(urls()).toContain(ACME);
    expect((await recordOf(ACME))?.fromApp).toBe(false);
  });

  test("a reload", async () => {
    await connect({ tabs: [{ url: BIRCH }, { url: ACME }] });
    await pretend.person.go((await unloadTab(pretend.tabs()[1]!.tabId))!);
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect((await recordOf(ACME))?.fromApp).toBe(false);
  });
});

describe("a link no rule names a profile for", () => {
  const wrong = (url: string, at: number, to = HOME, asked = url) => ({
    documentId: expect.any(String),
    kind: "wrong",
    url,
    asked,
    at,
    to,
  });

  test("stays, and is asked about once Chrome has run for 10 seconds", async () => {
    await connect({ rules: [] });
    await pretend.tick(STARTING - 1);
    await pretend.person.fromApp(ACME);
    await pretend.tick(1);
    await pretend.person.fromApp(CEDAR);
    expect(await records(ACME)).toEqual([left]);
    expect(await records(CEDAR)).toEqual([{ ...left, question: wrong(CEDAR, NOON + STARTING) }]);
    expect(urls()).toEqual([BIRCH, ACME, CEDAR]);
    expect(said("open")).toEqual([]);
  });

  test("is asked about although Layby's code has just started", async () => {
    await connectEarlier({ rules: [] });
    pretend.stop();
    await start();
    await welcome();
    await pretend.person.fromApp(ACME);
    expect(await records(ACME)).toEqual([{ ...left, question: wrong(ACME, NOON + STARTING) }]);
  });

  test("isn't asked about when Chrome starts again, for 10 seconds", async () => {
    await connectEarlier({ rules: [] });
    pretend.quit();
    await pretend.restart({ restore: true });
    await start();
    await welcome();
    await pretend.person.fromApp(ACME);
    expect(await records(ACME)).toEqual([left]);
  });

  test("keeps the clicked address and the page it led to", async () => {
    await connectEarlier({ rules: [] });
    await pretend.person.fromApp(ACME, { leadsTo: CEDAR });
    expect(await records(CEDAR)).toEqual([
      { ...left, question: wrong(CEDAR, NOON + STARTING, HOME, ACME) },
    ]);
  });

  test("offers the profile its site last went to", async () => {
    await connectEarlier({}, [freelance, home]);
    await pretend.person.fromApp(ACME);
    await answer("done");
    await ask({ do: "edit", edit: { type: "delete-rule", id: acmeGoesHome.id } });
    await pretend.person.fromApp("https://acme.example/invoices");
    await pretend.person.fromApp(CEDAR);
    const offered = async (url: string) => (await recordOf(url))?.question?.to;
    expect(await offered("https://acme.example/invoices")).toBe(HOME);
    expect(await offered(CEDAR)).toBe(FREELANCE);
  });

  test.each<[string, () => Promise<void>]>([
    ["no other profile has Layby", () => connectEarlier({ rules: [] }, [])],
    [
      "there's no helper",
      async () => {
        await begin({ rules: [], helper: "not-installed" });
        await pretend.tick(STARTING);
      },
    ],
    [
      "its rule names this profile",
      () => connectEarlier({ rules: [rule("acme.example", { profile: HERE })] }),
    ],
    ["link handling is off", () => connectEarlier({ rules: [], linksOn: false })],
  ])("isn't asked about when %s", async (_, prepare) => {
    await prepare();
    await pretend.person.fromApp(ACME);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect((await recordOf(ACME))?.question).toBeUndefined();
  });

  test.each<[string, (tabId: number) => Promise<unknown>]>([
    ["a typed address", () => pretend.person.open(ACME)],
    ["a bookmark", (tabId) => pretend.person.bookmark(tabId, ACME)],
    ["a link in a page", (tabId) => pretend.person.link(tabId, ACME)],
    [
      "a reload",
      async (tabId) => {
        await pretend.person.navigate(tabId, ACME);
        await pretend.person.open(CEDAR);
        await pretend.person.go((await unloadTab(tabId))!);
      },
    ],
  ])("is something else than %s, which is never asked about", async (_, act) => {
    await connectEarlier({ rules: [] });
    await act(pretend.tabs()[0]!.tabId);
    await pretend.tick(MINUTE);
    expect(urls()).toContain(ACME);
    expect((await recordOf(ACME))?.question).toBeUndefined();
  });
});

describe("a link that's already open", () => {
  const DRAGGING = "Tabs cannot be edited right now (user may be dragging a tab).";
  const already = (at = NOON + STARTING) => ({
    kind: "open-already",
    url: ACME,
    at,
    documentId: expect.any(String),
  });
  const twoTabs = [{ url: ACME }, { url: BIRCH, active: true }];
  const front = () => pretend.tabs().filter(({ active }) => active);
  const beginOpen = (how: Parameters<typeof begin>[0] = {}) =>
    connectEarlier({ rules: [], tabs: twoTabs, ...how });

  /** The tab from before is in front, the link's own has closed, and both are recorded once. */
  async function expectWent(before: number, question: object | null = already()) {
    expect(pretend.tabs().map(({ url }) => url)).toEqual([ACME, BIRCH]);
    expect(front().map(({ tabId }) => tabId)).toEqual([before]);
    const [open, ...rest] = await records(ACME);
    expect(open).toMatchObject({ state: "open", arrival: undefined });
    expect((open as { question?: object }).question ?? null).toEqual(question);
    expect(rest).toEqual([duplicate]);
  }
  const oldTab = () => pretend.tabs()[0]!.tabId;

  test("takes the person to that tab, and its own closes", async () => {
    await beginOpen();
    const before = oldTab();
    await pretend.person.fromApp(ACME);
    await expectWent(before);
    await lookAgain();
    await expectWent(before);
  });

  test("takes the person to a tab in another window", async () => {
    await beginOpen();
    const { tabId, windowId } = pretend.tabs()[0]!;
    const other = await pretend.person.openWindow([CEDAR]);
    await pretend.person.fromApp(ACME, { windowId: other });
    expect(pretend.tabs().map((tab) => tab.url)).toEqual([ACME, BIRCH, CEDAR]);
    expect(await currentWindowId()).toBe(windowId);
    expect(front().map((tab) => tab.tabId)).toContain(tabId);
  });

  test("is found by the clicked address, when it led somewhere else", async () => {
    await beginOpen();
    const before = oldTab();
    await pretend.person.fromApp(ACME, { leadsTo: CEDAR });
    expect(pretend.tabs().map(({ url }) => url)).toEqual([ACME, BIRCH]);
    expect(front().map(({ tabId }) => tabId)).toEqual([before]);
    expect(await records(CEDAR)).toEqual([duplicate]);
  });

  test("keeps the clicked address in Closed tabs when only the landing page is open", async () => {
    await beginOpen({ tabs: [{ url: CEDAR }, { url: BIRCH, active: true }] });
    const before = oldTab();
    await pretend.person.fromApp(ACME, { leadsTo: CEDAR });
    expect(urls()).toEqual([CEDAR, BIRCH]);
    expect(front().map(({ tabId }) => tabId)).toEqual([before]);
    expect(await closed()).toMatchObject([{ url: ACME, why: { kind: "duplicate" } }]);
  });

  test("stays when the addresses differ only after ?", async () => {
    await beginOpen();
    await pretend.person.fromApp(`${ACME}?week=3`);
    expect(urls()).toEqual([ACME, BIRCH, `${ACME}?week=3`]);
    expect((await recordOf(ACME))?.question).toBeUndefined();
  });

  test("is sent all the same when a rule names another profile", async () => {
    await beginOpen({ rules: [acmeGoesHome] });
    await pretend.person.fromApp(ACME);
    expect(asked()).toEqual([[HOME, ACME]]);
  });

  test("goes there without a helper too", async () => {
    await begin({ rules: [], tabs: twoTabs, helper: "not-installed" });
    await pretend.tick(STARTING);
    const before = oldTab();
    await pretend.person.fromApp(ACME);
    await expectWent(before);
  });

  test("goes there without a question when Chrome has just started", async () => {
    await connect({ rules: [], tabs: twoTabs });
    const before = oldTab();
    await pretend.person.fromApp(ACME);
    await expectWent(before, null);
  });

  test("stays while link handling is off", async () => {
    await beginOpen({ linksOn: false });
    await pretend.person.fromApp(ACME);
    expect(urls()).toEqual([ACME, BIRCH, ACME]);
  });

  test("and a page typed twice stays open twice", async () => {
    await beginOpen();
    await pretend.person.open(ACME);
    await lookAgain();
    expect(urls()).toEqual([ACME, BIRCH, ACME]);
  });

  test("keeps the question of the first click when a link is clicked twice", async () => {
    await connectEarlier({ rules: [] });
    const first = await pretend.person.fromApp(ACME);
    await pretend.person.fromApp(ACME);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(front().map(({ tabId }) => tabId)).toEqual([first]);
    expect((await recordOf(ACME))?.question).toMatchObject({ kind: "wrong", url: ACME });
  });

  test("leaves one tab when two clicks were waiting for the helper", async () => {
    await connectEarlier({ rules: [] });
    await pretend.helper.end();
    await pretend.tick(MINUTE);
    const first = await pretend.person.fromApp(ACME);
    await pretend.tick(1);
    await pretend.person.fromApp(ACME);
    expect(urls()).toEqual([BIRCH, ACME, ACME]);
    await welcome();
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(front().map(({ tabId }) => tabId)).toEqual([first]);
    expect((await recordOf(ACME))?.question).toMatchObject({ kind: "wrong", url: ACME });
  });

  const isAsking = (tab: SavedTab) => tab.state === "open" && tab.question?.kind === "open-already";
  const isLeaving = (tab: SavedTab) => tab.state === "open" && !!tab.leaving;
  const isClosed = (tab: SavedTab) => tab.state === "closed";

  test("is asked about when the other tab closes just before", async () => {
    await beginOpen();
    const before = oldTab();
    beforeSaving = { a: isAsking, act: () => void pretend.person.close(before) };
    await pretend.person.fromApp(ACME);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect((await recordOf(ACME))?.question).toMatchObject({ kind: "wrong" });
  });

  test("is asked about when the other tab goes elsewhere just before its own closes", async () => {
    await beginOpen();
    const before = oldTab();
    beforeSaving = { a: isLeaving, act: () => void pretend.person.navigate(before, CEDAR) };
    await pretend.person.fromApp(ACME);
    expect(urls()).toEqual([CEDAR, BIRCH, ACME]);
    expect((await recordOf(ACME))?.question).toMatchObject({ kind: "wrong" });
  });

  test("stays when the person opens another page in its tab just before it closes", async () => {
    await beginOpen();
    beforeSaving = {
      a: isLeaving,
      act: () => void pretend.person.navigate(pretend.tabs()[2]!.tabId, CEDAR),
    };
    await pretend.person.fromApp(ACME);
    await lookAgain();
    expect(urls()).toEqual([ACME, BIRCH, CEDAR]);
    expect(await records(CEDAR)).toEqual([left]);
  });

  test("waits for a drag to end, then goes there", async () => {
    await beginOpen();
    const before = oldTab();
    pretend.drag(true);
    await pretend.person.fromApp(ACME);
    expect(urls()).toEqual([ACME, BIRCH, ACME]);
    pretend.drag(false);
    await pretend.tick(1_000);
    await expectWent(before, already(NOON + STARTING + 1_000));
  });

  test("closes in the end when a drag begins just before it does", async () => {
    await beginOpen();
    const before = oldTab();
    pretend.fail("tabs.remove", DRAGGING);
    await pretend.person.fromApp(ACME);
    await pretend.tick(1_000);
    await expectWent(before);
  });

  test("stays when Chrome won't close it, and doesn't take the person back again", async () => {
    await beginOpen();
    pretend.fail("tabs.remove");
    const tabId = await pretend.person.fromApp(ACME);
    await pretend.person.go(tabId);
    await pretend.tick(MINUTE);
    expect(urls()).toEqual([ACME, BIRCH, ACME]);
    expect(front().map((tab) => tab.tabId)).toEqual([tabId]);
  });

  test.each([
    ["the decision", isAsking],
    ["why it closes", isLeaving],
  ])("closes in the end when %s can't be saved at first", async (_, a) => {
    await beginOpen();
    const before = oldTab();
    beforeSaving = { a, act: () => pretend.fail("save") };
    await pretend.person.fromApp(ACME);
    expectLogged("Layby couldn't finish its links round.");
    await pretend.tick(MINUTE);
    await expectWent(before, { ...already(), at: expect.any(Number) });
  });

  test.each([
    ["before", "the decision", isAsking],
    ["after", "the decision", isAsking],
    ["before", "why it closes", isLeaving],
    ["after", "why it closes", isLeaving],
    ["before", "that it closed", isClosed],
    ["after", "that it closed", isClosed],
  ] as const)("a stop %s %s is saved leaves one tab, listed once", async (when, _, a) => {
    await beginOpen();
    const before = oldTab();
    beforeSaving = { a, act: () => pretend.stopAt("save", when) };
    await pretend.person.fromApp(ACME);
    await start();
    await welcome();
    await expectWent(before);
  });

  test.each(["before", "after"] as const)(
    "a stop %s its tab closes leaves one tab, listed once",
    async (when) => {
      await beginOpen();
      const before = oldTab();
      pretend.stopAt("tabs.remove", when);
      await pretend.person.fromApp(ACME);
      await start();
      await welcome();
      await expectWent(before);
    },
  );
});

describe("while link handling is off", () => {
  test("nothing moves", async () => {
    await connect({ linksOn: false });
    await pretend.person.fromApp(ACME);
    await lookAgain();
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
  });

  test("a link that was waiting for the helper stays", async () => {
    await begin();
    await pretend.person.fromApp(ACME);
    await ask({ do: "links", on: false });
    await welcome();
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
  });
});

describe("while the helper is connecting", () => {
  test("a link waits, and is sent when the helper answers late", async () => {
    await begin();
    await pretend.person.fromApp(ACME);
    await pretend.tick(4_999);
    await lookAgain();
    expect(await recordOf(ACME)).toMatchObject({
      fromApp: false,
      arrival: { asked: ACME, at: NOON },
    });
    expect(said("open")).toEqual([]);
    await welcome();
    expect(asked()).toEqual([[HOME, ACME]]);
  });

  test("a link is left after 5 seconds without an answer", async () => {
    await begin();
    await pretend.person.fromApp(ACME);
    await pretend.tick(5_000);
    expect(await records(ACME)).toEqual([left]);
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
  });
});

describe("a page another profile sent here", () => {
  // The rules are shared, so one that sent a page here could send it on from here.
  const expected: Expected = {
    requestId: crypto.randomUUID(),
    from: HOME,
    url: ACME,
    reason: "rule",
  };
  const confirmed = { type: "answer", requestId: expected.requestId, result: "done" };

  test.each<[string, () => Promise<void>]>([
    [
      "before the helper answers",
      async () => {
        await pretend.person.fromApp(ACME);
        await welcome([home], [expected]);
      },
    ],
    [
      "after the helper answers",
      async () => {
        await welcome([home], [expected]);
        await pretend.person.fromApp(ACME);
      },
    ],
  ])("isn't sent on when Chrome opens it %s", async (_, arrive) => {
    await begin();
    await arrive();
    await lookAgain();
    expect(said("open")).toEqual([]);
    expect(said("answer")).toEqual([confirmed]);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await records(ACME)).toEqual([left]);
  });

  test("isn't sent on when Layby opens it", async () => {
    await connect();
    const message: FromHelper = { type: "open", ...expected };
    await pretend.helper.say(message);
    await lookAgain();
    expect(said("open")).toEqual([]);
    expect(said("answer")).toEqual([confirmed]);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await records(ACME)).toEqual([left]);
  });
});

describe("when a save fails", () => {
  const isDecided = (tab: SavedTab) => tab.fromApp && tab.state === "open" && !tab.sending;

  test("before the link is sent, it's sent once when Layby tries again", async () => {
    await begin();
    await pretend.person.fromApp(ACME);
    beforeSaving = { a: isDecided, act: () => pretend.fail("save") };
    await welcome();
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
    expectLogged("Layby couldn't finish its links round.");
    await pretend.tick(MINUTE);
    expect(asked()).toEqual([[HOME, ACME]]);
  });

  test("as the link is being sent, it stays", async () => {
    await connect();
    beforeSaving = {
      a: (tab) => tab.state === "open" && !!tab.sending,
      act: () => pretend.fail("save"),
    };
    await pretend.person.fromApp(ACME);
    await lookAgain();
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await records(ACME)).toEqual([left]);
    expectLogged("Layby couldn't send a link to another profile.");
  });
});

describe("when the background code stops", () => {
  const isOpen = (tab: SavedTab) => tab.url === ACME && tab.state === "open";
  const saving = {
    arrival: (tab: SavedTab) => isOpen(tab) && "arrival" in tab && !!tab.arrival,
    decision: (tab: SavedTab) => isOpen(tab) && tab.fromApp,
    sending: (tab: SavedTab) => isOpen(tab) && "sending" in tab && !!tab.sending,
    leaving: (tab: SavedTab) => isOpen(tab) && "leaving" in tab && !!tab.leaving,
    closed: (tab: SavedTab) => tab.url === ACME && tab.state === "closed",
  };

  /** The other profile opens whatever it's asked to. */
  async function answerAll(): Promise<void> {
    for (const { requestId } of said("open")) {
      await pretend.helper.say({ type: "answer", requestId, result: "done" });
    }
  }

  // Sent, and where the tab is afterwards. One the other profile didn't confirm must be here.
  test.each<["before" | "after", keyof typeof saving, number, "here" | "moved"]>([
    ["before", "arrival", 0, "here"],
    ["after", "arrival", 1, "moved"],
    ["before", "decision", 1, "moved"],
    ["after", "decision", 0, "here"],
    ["before", "sending", 0, "here"],
    ["after", "sending", 0, "here"],
    ["before", "leaving", 1, "here"],
    ["after", "leaving", 1, "here"],
    ["before", "closed", 1, "moved"],
    ["after", "closed", 1, "moved"],
  ])("%s the %s is saved, the link is sent %i times and is %s", async (when, at, sent, where) => {
    await connect();
    beforeSaving = { a: saving[at], act: () => pretend.stopAt("save", when) };
    await pretend.person.fromApp(ACME);
    await answerAll();
    expect(beforeSaving).toBeNull();

    await start();
    await welcome();
    await answerAll();
    await lookAgain();

    expect(asked()).toEqual(Array.from({ length: sent }, () => [HOME, ACME]));
    expect(urls()).toEqual(where === "here" ? [BIRCH, ACME] : [BIRCH]);
    const found = await records(ACME);
    expect(found).toHaveLength(1);
    if (where === "moved") expect(found).toEqual([moved]);
    else expect(found).toMatchObject([{ state: "open", arrival: undefined, sending: undefined }]);
  });

  test("while the other profile is opening it, it stays and isn't sent again", async () => {
    await connect();
    await pretend.person.fromApp(ACME);
    pretend.stop();
    await start();
    await welcome();
    await answerAll();
    await lookAgain();
    expect(asked()).toEqual([[HOME, ACME]]);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await records(ACME)).toEqual([left]);
  });

  test.each([
    ["before", [BIRCH, ACME]],
    ["after", [BIRCH]],
  ] as const)("%s the tab here closes, the link isn't sent again", async (when, kept) => {
    await connect();
    await pretend.person.fromApp(ACME);
    pretend.stopAt("tabs.remove", when);
    await answerAll();
    await start();
    await welcome();
    await lookAgain();
    expect(asked()).toEqual([[HOME, ACME]]);
    expect(urls()).toEqual(kept);
    expect(await records(ACME)).toHaveLength(1);
  });
});
