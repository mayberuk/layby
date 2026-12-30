import { newShared } from "@layby/shared";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type MockInstance,
  test,
  vi,
} from "vite-plus/test";
import * as links from "../chrome/links";
import { ask } from "../chrome/messages";
import { saveSettings } from "../chrome/settings";
import { openStore } from "../chrome/store";
import { linksFeature } from "../features/links/feature";
import { arrivingFeature } from "../profiles/receive";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { startBackground } from "./start";

const NOON = Date.UTC(2026, 11, 29, 12);
const MINUTE = 60_000;
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const NEW_TAB = "chrome://newtab/";

type Commit = { tabId: number; url: string; type?: string; qualifiers?: string[] };

let pretend: PretendChrome;
let logged: MockInstance<typeof console.error>;
/** The background code's listener for pages that start, for what the pretend Chrome can't do. */
let hear: (commit: Commit) => Promise<void>;

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  pretend.remove();
  const unexpected = logged.mock.calls;
  logged.mockRestore();
  expect(unexpected).toEqual([]);
});

/** Without its round, which would decide about each arrival at once. */
const linksSwitch = { ...linksFeature, round: undefined };
const start = () => pretend.start(() => startBackground([linksSwitch]));

async function begin({ linksOn = true, url = ACME } = {}): Promise<void> {
  pretend = pretendChrome({ now: NOON, windows: [[{ url }]] });
  await saveSettings({ version: 1, installedAt: NOON, shared: newShared(), linksOn });
  const added = vi.spyOn(links, "onPageStart");
  await start();
  const [listener] = added.mock.calls[0]!;
  added.mockRestore();
  hear = async ({ tabId, url: address, type = "start_page", qualifiers = [] }) => {
    listener({ tabId, asked: null, url: address, by: links.startedBy(type, qualifiers) });
    await pretend.settle();
  };
}

const records = async () => (await openStore()).open();
const arrivals = async () => (await records()).flatMap(({ arrival }) => arrival ?? []);
const arrivalOf = async (tabId: number) =>
  (await records()).find((tab) => tab.tabId === tabId)?.arrival;
const firstTab = () => pretend.tabs()[0]!.tabId;

describe("a link clicked in another app", () => {
  test("is noted on the new tab it opens", async () => {
    await begin();
    const tabId = await pretend.person.fromApp(BIRCH);
    expect(await arrivalOf(tabId)).toEqual({ asked: BIRCH, at: NOON });
    expect(await arrivals()).toHaveLength(1);
  });

  test("is noted on the blank tab Chrome uses for it", async () => {
    await begin({ url: NEW_TAB });
    const tabId = firstTab();
    await pretend.person.navigate(tabId, BIRCH);
    await hear({ tabId, url: BIRCH });
    expect(await arrivalOf(tabId)).toEqual({ asked: BIRCH, at: NOON });
  });

  test("keeps the address that was clicked when the server redirects it", async () => {
    await begin();
    const tabId = await pretend.person.fromApp(BIRCH, { leadsTo: CEDAR });
    expect(await arrivalOf(tabId)).toEqual({ asked: BIRCH, at: NOON });
    expect((await records()).find((tab) => tab.tabId === tabId)?.url).toBe(CEDAR);
  });

  test("still waits when the page redirects itself", async () => {
    await begin();
    const tabId = await pretend.person.fromApp(BIRCH);
    await pretend.tick(MINUTE);
    await hear({ tabId, url: CEDAR, type: "link", qualifiers: ["client_redirect"] });
    expect(await arrivalOf(tabId)).toEqual({ asked: BIRCH, at: NOON });
  });

  test("is over once the person goes on to another page", async () => {
    await begin();
    const tabId = await pretend.person.fromApp(BIRCH);
    await pretend.person.navigate(tabId, CEDAR);
    expect(await arrivalOf(tabId)).toBeUndefined();
  });

  test("isn't noted for a page that isn't on the web", async () => {
    await begin();
    await pretend.person.fromApp("chrome://version/");
    expect(await arrivals()).toEqual([]);
  });

  test("does nothing for a tab that has gone", async () => {
    await begin();
    const before = await records();
    await hear({ tabId: 999, url: BIRCH });
    expect(await records()).toEqual(before);
  });

  test("says so when it can't be saved", async () => {
    await begin();
    pretend.fail("save");
    await hear({ tabId: firstTab(), url: ACME });
    expect(logged.mock.calls.map(([text]) => text)).toEqual([
      "Layby couldn't note a link from another app.",
    ]);
    logged.mockClear();
    expect(await arrivals()).toEqual([]);
  });

  test.each([
    ["before", []],
    ["after", [{ asked: ACME, at: NOON }]],
  ] as const)("with a stop %s the save, what was saved is what stays", async (when, kept) => {
    await begin();
    pretend.stopAt("save", when);
    await hear({ tabId: firstTab(), url: ACME });
    await start();
    expect(await arrivals()).toEqual(kept);
  });
});

describe("no arrival is saved for", () => {
  test.each([
    ["a typed address", () => pretend.person.open(BIRCH)],
    ["a link in a page", () => pretend.person.link(firstTab(), BIRCH)],
    ["a bookmark", () => pretend.person.bookmark(firstTab(), BIRCH)],
    ["a reload", () => hear({ tabId: firstTab(), url: ACME, type: "reload" })],
  ])("%s", async (_, act) => {
    await begin();
    await act();
    expect(await arrivals()).toEqual([]);
  });

  test("Back to a page that came from another app", async () => {
    await begin();
    const tabId = await pretend.person.fromApp(BIRCH);
    await pretend.person.navigate(tabId, CEDAR);
    await pretend.person.back(tabId);
    expect(await arrivals()).toEqual([]);
  });

  test("a tab that's closed and reopened", async () => {
    await begin();
    await pretend.person.close(await pretend.person.fromApp(BIRCH));
    await pretend.person.reopenLast();
    expect(pretend.tabs().map((tab) => tab.url)).toContain(BIRCH);
    expect(await arrivals()).toEqual([]);
  });

  test("a tab Chrome restores after quitting", async () => {
    await begin();
    await pretend.person.fromApp(BIRCH);
    pretend.quit();
    await pretend.restart({ restore: true });
    await start();
    expect((await records()).map((tab) => tab.url)).toContain(BIRCH);
    expect(await arrivals()).toEqual([]);
  });
});

test.each(["rule", "move"] as const)(
  "a profile started for a redirecting link confirms it with link handling off (%s)",
  async (reason) => {
    pretend = pretendChrome({ now: NOON, windows: [[{ url: NEW_TAB }]] });
    pretend.helper.is("here");
    await saveSettings({ version: 1, installedAt: NOON, shared: newShared(), linksOn: false });
    await pretend.start(() => startBackground([arrivingFeature]));
    // The page has redirected before the helper says which address to expect.
    await pretend.person.fromApp(BIRCH, { leadsTo: CEDAR });
    const request = {
      requestId: crypto.randomUUID(),
      from: crypto.randomUUID(),
      url: BIRCH,
      reason,
    };
    await pretend.helper.say({
      type: "welcome",
      protocol: 1,
      others: [],
      shared: null,
      expect: [request],
    });
    expect(pretend.helper.received().slice(1)).toEqual([
      { type: "answer", requestId: request.requestId, result: "done" },
    ]);
    expect(await arrivals()).toEqual([]);
  },
);

describe("while link handling is off", () => {
  test("no arrival is saved", async () => {
    await begin({ linksOn: false });
    const tabId = await pretend.person.fromApp(BIRCH);
    expect((await records()).map((tab) => tab.tabId)).toContain(tabId);
    expect(await arrivals()).toEqual([]);
  });

  test("the arrivals that were waiting are dropped, and stay dropped", async () => {
    await begin();
    await pretend.person.fromApp(BIRCH);
    expect(await arrivals()).toHaveLength(1);

    await ask({ do: "links", on: false });
    await pretend.settle();
    expect(await arrivals()).toEqual([]);

    await ask({ do: "links", on: true });
    await pretend.settle();
    expect(await arrivals()).toEqual([]);
  });
});
