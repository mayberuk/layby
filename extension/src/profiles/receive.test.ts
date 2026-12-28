import type { Expected } from "@layby/shared/protocol";
import { expect, onTestFinished, test, vi } from "vite-plus/test";
import { liveTabs } from "../chrome/tabs";
import type { Round } from "../tabs/feature";
import { startBackground } from "../tabs/start";
import { pretendChrome } from "../testing/pretend-chrome";
import { arrivingFeature } from "./receive";

const ACME = "https://acme.example/work#top";
const BIRCH = "http://birch.example/";
const FROM = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";
const request = (url: string): Expected => ({
  from: FROM,
  requestId: crypto.randomUUID(),
  reason: "rule",
  url,
});
const done = ({ requestId }: Expected) => ({ type: "answer", requestId, result: "done" });
const refused = ({ requestId }: Expected) => ({ type: "answer", requestId, result: "refused" });

async function begin() {
  const pretend = pretendChrome({ windows: [[{ url: BIRCH }]] });
  onTestFinished(pretend.remove);
  pretend.helper.is("here");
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
  const { pretend, keeper, welcome, answers, tabs, marks } = await begin();
  const destination = "https://acme.example/signed-in";
  const id = await pretend.person.fromApp(ACME, { leadsTo: destination });
  const tab = (await keeper.store.open()).find((each) => each.tabId === id)!;
  await keeper.store.write({ put: [{ ...tab, arrival: { asked: ACME, at: 1 } }] });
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
    const live = await liveTabs();
    expect(live).toMatchObject([{ url: BIRCH, pendingUrl: ACME }]);
    expect(await arrivingFeature.round!({ ...round(), live })).toBe(true);
    expect(answers()).toEqual([done(item)]);
    await back;
  });
  await pretend.settle();
  expect(await marks()).toEqual([[ACME, true, undefined]]);
});
