import type { OtherProfile, Result, ToHelper } from "@layby/shared/protocol";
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
import { openStore } from "../../chrome/store";
import { startBackground } from "../../tabs/start";
import { type PretendChrome, type PretendTab, pretendChrome } from "../../testing/pretend-chrome";
import { moveFeature } from "./feature";

const NOON = Date.UTC(2026, 11, 29, 12);
const MINUTE = 60_000;
const ACME = "https://acme.example/report";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const HOME = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";
const home: OtherProfile = { id: HOME, name: "Home", here: true };

let pretend: PretendChrome;
let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  pretend.remove();
  const unexpected = [...logged.mock.calls];
  vi.restoreAllMocks();
  expect(unexpected).toEqual([]);
});

function expectLogged(...texts: string[]): void {
  expect(logged.mock.calls.map(([text]) => text)).toEqual(texts);
  logged.mockClear();
}

const start = () => pretend.start(() => startBackground([moveFeature]));
const welcome = () =>
  pretend.helper.say({
    type: "welcome",
    protocol: 1,
    others: [home],
    shared: null,
    expect: [],
  });

async function begin(
  windows: PretendTab[][] = [[{ url: BIRCH }, { url: ACME }, { url: CEDAR }]],
): Promise<void> {
  pretend = pretendChrome({ now: NOON, windows });
  pretend.helper.is("here");
  await start();
  await welcome();
}

type Open = Extract<ToHelper, { type: "open" }>;
const opens = () =>
  pretend.helper.received().filter((message): message is Open => message.type === "open");
const answer = (result: Result) =>
  pretend.helper.say({ type: "answer", requestId: opens().at(-1)!.requestId, result });

const bars = () =>
  [...Map.groupBy(pretend.tabs(), (tab) => tab.windowId).values()].map((tabs) =>
    tabs.map(({ url }) => url),
  );
const open = async () => (await openStore()).open();
const closed = async () => (await openStore()).closed();
const recordOf = async (url: string) => (await open()).find((tab) => tab.url === url)!;
/** Every record, so that a tab in two lists or in none shows up. */
const listed = async () =>
  [...(await open()), ...(await closed())].map(({ url, state }) => `${url} ${state}`).sort();
const savedUndo = async () => (await openStore()).undo();

async function move(url = ACME) {
  const { key } = await recordOf(url);
  const answered = ask({ do: "move", key, to: HOME });
  await pretend.settle();
  return { key, answered };
}
/** Moves the tab, and gives the id that undoes it. */
async function moved(): Promise<string> {
  const { answered } = await move();
  await answer("done");
  const result = await answered;
  if (!result.ok || result.undo === null) throw new Error("The tab wasn't moved.");
  await pretend.settle();
  return result.undo;
}

const allOpen = [`${ACME} open`, `${BIRCH} open`, `${CEDAR} open`];

/** The tab is open here once, nothing says it left, and there's nothing to undo. */
async function expectStayed(): Promise<void> {
  expect(bars()).toEqual([[BIRCH, ACME, CEDAR]]);
  expect(await listed()).toEqual(allOpen);
  const record = await recordOf(ACME);
  expect(record.sending).toBeUndefined();
  expect(record.leaving).toBeNull();
  expect(await savedUndo()).toBeNull();
}

describe("a tab the person moves", () => {
  test("closes here only once the other profile has it, and is listed as moved there", async () => {
    await begin();
    const { key, answered } = await move();
    expect(opens()).toEqual([
      { type: "open", requestId: expect.any(String), to: HOME, url: ACME, reason: "move" },
    ]);
    await pretend.tick(MINUTE - 1);
    expect(bars()).toEqual([[BIRCH, ACME, CEDAR]]);
    expect((await recordOf(ACME)).sending).toEqual({ to: HOME, at: NOON });

    await answer("done");
    expect(await answered).toEqual({ ok: true, undo: expect.any(String) });
    expect(bars()).toEqual([[BIRCH, CEDAR]]);
    expect(await closed()).toMatchObject([
      { key, url: ACME, why: { kind: "moved", to: HOME, name: "Home" } },
    ]);
    expect(await listed()).toEqual([`${ACME} closed`, `${BIRCH} open`, `${CEDAR} open`]);
    expect(opens()).toHaveLength(1);
  });

  test("comes back to its place, group and mark with Undo, and the other profile isn't asked", async () => {
    await begin();
    await pretend.person.group([pretend.tabs()[1]!.tabId], "Reviews");
    await ask({ do: "keep", key: (await recordOf(ACME)).key, kept: true });
    const undo = await moved();
    expect(await ask({ do: "undo", id: undo })).toEqual({ ok: true, undo: null });
    await pretend.settle();
    expect(pretend.tabs().map(({ url, group }) => [url, group])).toEqual([
      [BIRCH, null],
      [ACME, "Reviews"],
      [CEDAR, null],
    ]);
    expect(await recordOf(ACME)).toMatchObject({ kept: true, movedByHand: true });
    expect(await listed()).toEqual(allOpen);
    expect(opens()).toHaveLength(1);
  });

  test("may be the only one in its window while another window is open", async () => {
    await begin([[{ url: BIRCH }], [{ url: ACME }]]);
    await moved();
    expect(bars()).toEqual([[BIRCH]]);
    expect(await listed()).toEqual([`${ACME} closed`, `${BIRCH} open`]);
  });

  test("doesn't hold up other actions while the other profile answers", async () => {
    await begin();
    const { answered } = await move();
    const { key } = await recordOf(BIRCH);
    expect(await ask({ do: "keep", key, kept: true })).toEqual({ ok: true, undo: null });
    expect((await recordOf(BIRCH)).kept).toBe(true);
    await answer("done");
    expect(await answered).toMatchObject({ ok: true });
  });
});

describe("a tab stays open here", () => {
  test.each<[Result, string]>([
    ["refused", "refused"],
    ["no-such-profile", "no-answer"],
    ["cannot-start", "no-answer"],
    ["no-answer", "no-answer"],
  ])("when the answer is %s, and the popup hears %s", async (result, problem) => {
    await begin();
    const { answered } = await move();
    await answer(result);
    expect(await answered).toEqual({ ok: false, problem });
    await expectStayed();
  });

  test("when the helper stops before the answer", async () => {
    await begin();
    const { answered } = await move();
    await pretend.helper.end();
    expect(await answered).toEqual({ ok: false, problem: "no-answer" });
    await expectStayed();
  });

  test("when there's no helper, and nothing is sent", async () => {
    pretend = pretendChrome({
      now: NOON,
      windows: [[{ url: BIRCH }, { url: ACME }, { url: CEDAR }]],
    });
    await start();
    const { answered } = await move();
    expect(await answered).toEqual({ ok: false, problem: "no-helper" });
    expect(opens()).toEqual([]);
    await expectStayed();
  });

  test("when it's the profile's only tab, and nothing is sent", async () => {
    await begin([[{ url: ACME }]]);
    const { answered } = await move();
    expect(await answered).toEqual({ ok: false, problem: "last-tab" });
    expect(opens()).toEqual([]);
    expect(await listed()).toEqual([`${ACME} open`]);
    expect(await savedUndo()).toBeNull();
  });

  test("when the others close before the answer", async () => {
    await begin([[{ url: BIRCH }, { url: ACME }]]);
    const { answered } = await move();
    await pretend.person.close(pretend.tabs()[0]!.tabId);
    await answer("done");
    expect(await answered).toEqual({ ok: false, problem: "last-tab" });
    expect(bars()).toEqual([[ACME]]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} closed`]);
  });

  test("when it isn't a web page, which the other profile would refuse", async () => {
    const file = "file:///report.txt";
    await begin([[{ url: BIRCH }, { url: file }]]);
    const { answered } = await move(file);
    expect(await answered).toEqual({ ok: false, problem: "refused" });
    expect(opens()).toEqual([]);
    expect(await listed()).toEqual([`${file} open`, `${BIRCH} open`]);
  });

  test("when it goes to another page before the answer", async () => {
    await begin();
    const { answered } = await move();
    const next = `${ACME}/next`;
    await pretend.person.navigate(pretend.tabs()[1]!.tabId, next);
    await answer("done");
    expect(await answered).toEqual({ ok: false, problem: "changed" });
    expect(bars()).toEqual([[BIRCH, next, CEDAR]]);
    expect(await savedUndo()).toBeNull();
  });

  test("when it can't be saved before it's sent, and nothing is sent", async () => {
    await begin();
    pretend.fail("save");
    const { answered } = await move();
    expect(await answered).toEqual({ ok: false, problem: "failed" });
    expectLogged("Layby couldn't move.");
    expect(opens()).toEqual([]);
    await expectStayed();
  });

  test("when it can't be saved once the other profile has it", async () => {
    await begin();
    const { answered } = await move();
    pretend.fail("save");
    await answer("done");
    expect(await answered).toEqual({ ok: false, problem: "failed" });
    expectLogged("Layby couldn't move.");
    await expectStayed();
  });
});

test("a tab that has already gone can't be moved", async () => {
  await begin();
  const { key } = await recordOf(ACME);
  await pretend.person.close(pretend.tabs()[1]!.tabId);
  expect(await ask({ do: "move", key, to: HOME })).toEqual({ ok: false, problem: "gone" });
  expect(await ask({ do: "move", key: "unknown", to: HOME })).toEqual({
    ok: false,
    problem: "gone",
  });
  expect(opens()).toEqual([]);
  expect(await closed()).toMatchObject([{ key, why: { kind: "person" } }]);
});

test("a move that can't be undone still closes the tab here and lists it", async () => {
  await begin();
  const { answered } = await move();
  // Saved before the tab closes, and once it has.
  pretend.fail("save", "Disk full", 2);
  await answer("done");
  expect(await answered).toEqual({ ok: true, undo: null });
  expectLogged("Layby couldn't save how to undo a move.");
  expect(bars()).toEqual([[BIRCH, CEDAR]]);
  expect(await listed()).toEqual([`${ACME} closed`, `${BIRCH} open`, `${CEDAR} open`]);
});

describe("when Chrome stops Layby", () => {
  test("while the other profile answers, the tab stays and isn't sent again", async () => {
    await begin();
    const { answered } = await move();
    pretend.stop();
    expect(await answered).toEqual({ ok: false, problem: "failed" });
    await start();
    await welcome();
    await answer("done");
    expect(opens()).toHaveLength(1);
    await expectStayed();
  });

  test.each([
    ["before", [[BIRCH, ACME, CEDAR]], allOpen],
    ["after", [[BIRCH, CEDAR]], [`${ACME} closed`, `${BIRCH} open`, `${CEDAR} open`]],
  ] as const)("%s the tab closes, it's open or listed, once", async (when, tabs, records) => {
    await begin();
    const { answered } = await move();
    pretend.stopAt("tabs.remove", when);
    await answer("done");
    expect(await answered).toEqual({ ok: false, problem: "failed" });
    await start();
    expect(bars()).toEqual(tabs);
    expect(await listed()).toEqual(records);
    expect(opens()).toHaveLength(1);
  });
});
