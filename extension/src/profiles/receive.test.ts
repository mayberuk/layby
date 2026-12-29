import { newShared } from "@layby/shared";
import type { Expected, Reason } from "@layby/shared/protocol";
import { describe, expect, onTestFinished, test, vi } from "vite-plus/test";
import { saveSettings } from "../chrome/settings";
import * as chromeTabs from "../chrome/tabs";
import type { Round } from "../tabs/feature";
import { startBackground } from "../tabs/start";
import { pretendChrome } from "../testing/pretend-chrome";
import { arrivingFeature } from "./receive";
import { sendTab } from "./send-tab";

const ACME = "https://acme.example/work#top";
const BIRCH = "http://birch.example/";
const FROM = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";
const request = (url: string, reason: Reason = "rule"): Expected => ({
  from: FROM,
  requestId: crypto.randomUUID(),
  reason,
  url,
});
const done = ({ requestId }: Expected) => ({ type: "answer", requestId, result: "done" });
const refused = ({ requestId }: Expected) => ({ type: "answer", requestId, result: "refused" });

async function begin({ linksOn = false } = {}) {
  const pretend = pretendChrome({ windows: [[{ url: BIRCH }]] });
  onTestFinished(() => pretend.remove());
  pretend.helper.is("here");
  if (linksOn) await saveSettings({ version: 1, installedAt: 0, shared: newShared(), linksOn });
  let current: Round;
  await pretend.start(() =>
    startBackground([
      arrivingFeature,
      {
        name: "records",
        async round(round) {
          current = round;
          return false;
        },
      },
    ]),
  );
  const { keeper } = current!;
  const welcome = (expected: Expected[] = []) =>
    pretend.helper.say({
      type: "welcome",
      protocol: 1,
      others: [],
      shared: null,
      expect: expected,
    });
  const open = (item: Expected) => pretend.helper.say({ type: "open", ...item });
  const answers = () => pretend.helper.received().slice(1);
  const tabs = () => pretend.tabs().map(({ url, active }) => [url, active]);
  const marks = async () =>
    (await keeper.store.open()).map(({ url, fromApp, arrival }) => [url, fromApp, arrival]);
  return { pretend, keeper, welcome, open, answers, tabs, marks, round: () => current };
}

test("two requests for the whole address bring the same tab to the front", async () => {
  const { pretend, keeper, welcome, open, answers, tabs, marks } = await begin();
  await welcome();
  const other = "https://acme.example/work#end";
  await pretend.person.open(other);
  const first = request(ACME);
  await open(first);
  expect(tabs()).toEqual([
    [BIRCH, false],
    [other, false],
    [ACME, true],
  ]);
  expect(answers()).toEqual([done(first)]);
  expect(await marks()).toEqual([
    [BIRCH, false, undefined],
    [other, false, undefined],
    [ACME, true, undefined],
  ]);

  await pretend.person.go(pretend.tabs()[0]!.tabId);
  const tab = (await keeper.store.open()).find((each) => each.url === ACME)!;
  await keeper.store.write({ put: [{ ...tab, arrival: { asked: ACME, at: 1 } }] });
  const second = request(ACME);
  await open(second);
  expect(tabs()).toEqual([
    [BIRCH, false],
    [other, false],
    [ACME, true],
  ]);
  expect(answers()).toEqual([done(first), done(second)]);
  expect(await marks()).toEqual([
    [BIRCH, false, undefined],
    [other, false, undefined],
    [ACME, true, undefined],
  ]);
});

test.each(["file:///report.txt", "https://", "about:blank"])("refuses %s", async (url) => {
  const { welcome, open, answers, tabs } = await begin();
  await welcome();
  const item = request(url);
  await open(item);
  expect(answers()).toEqual([refused(item)]);
  expect(tabs()).toEqual([[BIRCH, true]]);
});

test.each([
  ["tabs.create", ACME],
  ["tabs.update", BIRCH],
  ["tabs.query", ACME],
  ["save", BIRCH],
] as const)("a failed %s cannot confirm receipt", async (call, url) => {
  const { pretend, welcome, open, answers, marks } = await begin();
  await welcome();
  pretend.fail(call);
  const item = request(url);
  await open(item);
  expect(answers()).toEqual([refused(item)]);
  expect(await marks()).toEqual([[BIRCH, false, undefined]]);
});

test("a tab that disappears while its mark is saved cannot be confirmed", async () => {
  const { pretend, keeper, welcome, open, answers, tabs } = await begin();
  await welcome();
  const { store } = keeper;
  const write = store.write.bind(store);
  const save = vi.spyOn(store, "write").mockImplementationOnce(async (change) => {
    expect(change.put).toMatchObject([{ state: "open", url: BIRCH, fromApp: true }]);
    await write(change);
    await pretend.person.close(pretend.tabs()[0]!.tabId);
  });
  const item = request(BIRCH);
  await open(item);
  expect(save).toHaveBeenCalledOnce();
  expect(tabs()).toEqual([]);
  expect(answers()).toEqual([refused(item)]);
});

test("welcome recognizes a redirect and never opens missing pages", async () => {
  const { pretend, keeper, welcome, answers, tabs, marks } = await begin({ linksOn: true });
  const destination = "https://acme.example/signed-in";
  await pretend.person.fromApp(ACME, { leadsTo: destination });
  const redirected = request(ACME);
  const absent = request("https://cedar.example/");
  const existing = request(BIRCH);
  await welcome([redirected, absent, existing]);
  expect(answers()).toEqual([done(redirected), done(existing)]);
  expect(keeper.profiles!.expected()).toEqual([absent]);
  expect(tabs()).toEqual([
    [BIRCH, false],
    [destination, true],
  ]);
  expect(await marks()).toEqual([
    [BIRCH, true, undefined],
    [destination, true, undefined],
  ]);
});

test("expect waits for Chrome to open the page and answers only once", async () => {
  const { pretend, welcome, answers, tabs, marks } = await begin();
  await welcome();
  const item = request(ACME);
  await pretend.helper.say({ type: "expect", ...item });
  expect(answers()).toEqual([]);
  expect(tabs()).toEqual([[BIRCH, true]]);
  await pretend.person.open(ACME);
  await pretend.person.go(pretend.tabs()[0]!.tabId);
  expect(answers()).toEqual([done(item)]);
  expect(await marks()).toEqual([
    [BIRCH, false, undefined],
    [ACME, true, undefined],
  ]);
});

test("an expectation can match a loading address while the previous page still shows", async () => {
  const { pretend, welcome, answers, round, keeper, marks } = await begin();
  await welcome();
  const id = pretend.tabs()[0]!.tabId;
  await pretend.person.navigate(id, ACME);
  await pretend.person.navigate(id, BIRCH);
  const item = request(ACME);
  await pretend.helper.say({ type: "expect", ...item });
  expect(answers()).toEqual([]);
  await keeper.inTurn(async () => {
    const back = pretend.person.back(id);
    const live = await chromeTabs.liveTabs();
    expect(live).toMatchObject([{ url: BIRCH, pendingUrl: ACME }]);
    expect(await arrivingFeature.round!({ ...round(), live })).toBe(true);
    expect(answers()).toEqual([done(item)]);
    await back;
  });
  await pretend.settle();
  expect(await marks()).toEqual([[ACME, true, undefined]]);
});

test("a page confirmed while it loads isn't left as an arrival once it starts", async () => {
  const { pretend, welcome, answers, round, keeper, marks } = await begin({ linksOn: true });
  await welcome();
  const item = request(ACME);
  await pretend.helper.say({ type: "expect", ...item });
  await keeper.inTurn(async () => {
    const opened = pretend.person.fromApp(ACME);
    const { saved, live } = await keeper.sync();
    expect(live).toMatchObject([{ url: BIRCH }, { pendingUrl: ACME }]);
    expect(await arrivingFeature.round!({ ...round(), saved, live })).toBe(true);
    expect(answers()).toEqual([done(item)]);
    await opened;
  });
  await pretend.settle();
  expect(answers()).toEqual([done(item)]);
  expect(await marks()).toEqual([
    [BIRCH, false, undefined],
    [ACME, true, undefined],
  ]);
});

test("the tab the browser opened is marked, not an older one at the same address", async () => {
  const { pretend, welcome, answers, keeper } = await begin({ linksOn: true });
  const older = await pretend.person.open(ACME);
  const opened = await pretend.person.fromApp(ACME);
  const item = request(ACME);
  await welcome([item]);
  expect(answers()).toEqual([done(item)]);
  const saved = await keeper.store.open();
  expect(saved.find((tab) => tab.tabId === older)?.fromApp).toBe(false);
  expect(saved.find((tab) => tab.tabId === opened)?.fromApp).toBe(true);
});

test("two expected pages with one address need a tab each", async () => {
  const { pretend, keeper, welcome, answers, marks } = await begin({ linksOn: true });
  await pretend.person.fromApp(ACME);
  const first = request(ACME);
  const second = request(ACME);
  await welcome([first, second]);
  expect(answers()).toEqual([done(first)]);
  expect(keeper.profiles!.expected()).toEqual([second]);

  await pretend.person.fromApp(ACME);
  expect(answers()).toEqual([done(first), done(second)]);
  expect(await marks()).toEqual([
    [BIRCH, false, undefined],
    [ACME, true, undefined],
    [ACME, true, undefined],
  ]);
});

async function beginSending() {
  const begun = await begin();
  const { pretend, keeper, welcome } = begun;
  await welcome();
  const [tab] = await keeper.store.open();
  const sent = sendTab(keeper, tab!.key, FROM);
  await pretend.settle();
  const sending = pretend.helper.received().filter((message) => message.type === "open");
  expect(sending).toHaveLength(1);
  const { requestId } = sending[0]!;
  const answerSend = () => pretend.helper.say({ type: "answer", requestId, result: "done" });
  const answers = () => pretend.helper.received().filter((message) => message.type === "answer");
  return { ...begun, sent, answerSend, answers };
}

test("a page sent here while its tab is being sent away opens in a tab that stays", async () => {
  const { open, sent, answerSend, answers, tabs, marks } = await beginSending();
  const item = request(BIRCH);
  await open(item);
  expect(answers()).toEqual([done(item)]);
  expect(tabs()).toEqual([
    [BIRCH, false],
    [BIRCH, true],
  ]);
  expect(await marks()).toEqual([
    [BIRCH, false, undefined],
    [BIRCH, true, undefined],
  ]);

  await answerSend();
  expect(await sent).toBe("moved");
  expect(tabs()).toEqual([[BIRCH, true]]);
  expect(await marks()).toEqual([[BIRCH, true, undefined]]);
});

test("an expected page isn't confirmed on a tab that is being sent away", async () => {
  const { pretend, keeper, answers, marks } = await beginSending();
  const item = request(BIRCH);
  await pretend.helper.say({ type: "expect", ...item });
  expect(answers()).toEqual([]);
  expect(keeper.profiles!.expected()).toEqual([item]);
  expect(await marks()).toEqual([[BIRCH, false, undefined]]);
});

test("a page that redirects as soon as it opens is still confirmed", async () => {
  const { pretend, keeper, welcome, open, answers, tabs, marks } = await begin();
  await welcome();
  const signIn = "https://login.example/";
  const sync = keeper.sync.bind(keeper);
  vi.spyOn(keeper, "sync")
    .mockImplementationOnce(sync)
    .mockImplementationOnce(async () => {
      await pretend.person.navigate(pretend.tabs()[1]!.tabId, signIn);
      const compared = await sync();
      expect(compared.live).toMatchObject([{ url: BIRCH }, { url: signIn }]);
      return compared;
    });
  const item = request(ACME);
  await open(item);
  expect(answers()).toEqual([done(item)]);
  expect(tabs()).toEqual([
    [BIRCH, false],
    [signIn, true],
  ]);
  expect(await marks()).toEqual([
    [BIRCH, false, undefined],
    [signIn, true, undefined],
  ]);
});

describe("a tab the person moved here", () => {
  const listed = async (keeper: Awaited<ReturnType<typeof begin>>["keeper"]) =>
    (await keeper.store.open()).map(({ url, fromApp, question }) => [url, fromApp, question]);

  /** Watches both calls that bring a window forward. */
  function windowsBroughtForward() {
    const going = vi.spyOn(chromeTabs, "goToTab");
    const opening = vi.spyOn(chromeTabs, "openInFront");
    onTestFinished(() => {
      going.mockRestore();
      opening.mockRestore();
    });
    return () => [...going.mock.calls, ...opening.mock.calls];
  }

  test("opens behind, and doesn't bring its window forward", async () => {
    const { keeper, welcome, open, answers, tabs } = await begin();
    await welcome();
    const forward = windowsBroughtForward();
    const item = request(ACME, "move");
    await open(item);
    expect(answers()).toEqual([done(item)]);
    expect(tabs()).toEqual([
      [BIRCH, true],
      [ACME, false],
    ]);
    expect(forward()).toEqual([]);
    expect(await listed(keeper)).toEqual([
      [BIRCH, false, undefined],
      [ACME, false, undefined],
    ]);
  });

  test("uses a tab already at that address, and leaves it behind", async () => {
    const { pretend, keeper, welcome, open, answers, tabs } = await begin();
    await welcome();
    await pretend.person.open(ACME, { active: false });
    const forward = windowsBroughtForward();
    const old = (await keeper.store.open()).find(({ url }) => url === ACME)!;
    const elapsed = 60_000;
    await pretend.tick(elapsed);
    const item = request(ACME, "move");
    await open(item);
    expect(answers()).toEqual([done(item)]);
    expect(tabs()).toEqual([
      [BIRCH, true],
      [ACME, false],
    ]);
    expect(forward()).toEqual([]);
    expect(await listed(keeper)).toEqual([
      [BIRCH, false, undefined],
      [ACME, false, undefined],
    ]);
    const moved = (await keeper.store.open()).find(({ url }) => url === ACME);
    expect(moved?.lastUsed).toBe(old.lastUsed + elapsed);
  });

  test("is refused when Chrome won't open it", async () => {
    const { pretend, welcome, open, answers, tabs } = await begin();
    await welcome();
    pretend.fail("tabs.create");
    const item = request(ACME, "move");
    await open(item);
    expect(answers()).toEqual([refused(item)]);
    expect(tabs()).toEqual([[BIRCH, true]]);
  });

  test.each(["before", "after"] as const)(
    "isn't taken for a link when its profile was started, and the page opened %s the helper said so",
    async (when) => {
      const { pretend, keeper, welcome, answers, marks } = await begin({ linksOn: true });
      const item = request(ACME, "move");
      if (when === "before") await pretend.person.fromApp(ACME);
      await welcome([item]);
      if (when === "after") await pretend.person.fromApp(ACME);
      expect(answers()).toEqual([done(item)]);
      expect(await marks()).toEqual([
        [BIRCH, false, undefined],
        [ACME, false, undefined],
      ]);
      expect((await listed(keeper))[1]).toEqual([ACME, false, undefined]);
    },
  );
});

test("a moved page confirmed while it loads isn't taken for a link once it starts", async () => {
  const { pretend, welcome, answers, round, keeper, marks } = await begin({ linksOn: true });
  await welcome();
  const item = request(ACME, "move");
  await pretend.helper.say({ type: "expect", ...item });
  await keeper.inTurn(async () => {
    const opened = pretend.person.fromApp(ACME);
    const { saved, live } = await keeper.sync();
    expect(await arrivingFeature.round!({ ...round(), saved, live })).toBe(true);
    await opened;
  });
  await pretend.settle();
  expect(answers()).toEqual([done(item)]);
  expect(await marks()).toEqual([
    [BIRCH, false, undefined],
    [ACME, false, undefined],
  ]);
});

describe("a tab the card moved here", () => {
  const NOW = Date.UTC(2026, 11, 29, 14, 10);
  const question = { kind: "moved", url: ACME, at: NOW };
  const saved = async (keeper: Awaited<ReturnType<typeof begin>>["keeper"]) =>
    (await keeper.store.open()).map(({ url, fromApp, question: asked }) => [url, fromApp, asked]);

  test("comes to the front and asks whether to do this every time", async () => {
    const { keeper, welcome, open, answers, tabs } = await begin();
    await welcome();
    const item = request(ACME, "card");
    await open(item);
    expect(answers()).toEqual([done(item)]);
    expect(tabs()).toEqual([
      [BIRCH, false],
      [ACME, true],
    ]);
    expect(await saved(keeper)).toEqual([
      [BIRCH, false, undefined],
      [ACME, true, question],
    ]);
  });

  test("asks when its profile was started for it", async () => {
    const { pretend, keeper, welcome, answers } = await begin({ linksOn: true });
    const item = request(ACME, "card");
    await welcome([item]);
    await pretend.person.fromApp(ACME);
    expect(answers()).toEqual([done(item)]);
    expect(await saved(keeper)).toEqual([
      [BIRCH, false, undefined],
      [ACME, true, question],
    ]);
  });
});
