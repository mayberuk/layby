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
import { saveSettings } from "../../chrome/settings";
import * as stores from "../../chrome/store";
import * as chromeTabs from "../../chrome/tabs";
import background from "../../entrypoints/background";
import type { SavedTab } from "../../tabs/saved-tab";
import { type PretendChrome, type PretendTab, pretendChrome } from "../../testing/pretend-chrome";

const NOON = Date.UTC(2026, 11, 29, 12);
const MINUTE = 60_000;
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
const { liveTabs } = chromeTabs;
let pretend: PretendChrome;
let logged: MockInstance<typeof console.error>;
/** What to do just before a record like this is next saved. */
let beforeSaving: { a: (tab: SavedTab) => boolean; act: () => void } | null;
/** Titles by address, because the pretend Chrome gives a link's page its title at once. */
let titles: Map<string, string>;

beforeEach(() => {
  beforeSaving = null;
  titles = new Map();
  vi.spyOn(chromeTabs, "liveTabs").mockImplementation(async () =>
    (await liveTabs()).map((tab) => ({ ...tab, title: titles.get(tab.url) ?? tab.title })),
  );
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
  return all.map((tab) =>
    tab.state === "open"
      ? { state: tab.state, fromApp: tab.fromApp, arrival: tab.arrival, sending: tab.sending }
      : { state: tab.state, why: tab.state === "closed" ? tab.why : undefined },
  );
}
const left = { state: "open", fromApp: true, arrival: undefined, sending: undefined };
const moved = { state: "closed", why: { kind: "moved", to: HOME, name: "Home" } };

/** Makes Layby look at its tabs again. */
async function lookAgain(): Promise<void> {
  await ask({ do: "look" });
  await pretend.settle();
  await pretend.person.go(pretend.tabs()[0]!.tabId);
}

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

  test("is sent as the page it led to, by the address that was clicked", async () => {
    await connect();
    await pretend.person.fromApp(ACME, { leadsTo: CEDAR });
    expect(asked()).toEqual([[HOME, CEDAR]]);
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

describe("a link whose page is still changing", () => {
  const PLACEHOLDER = "acme.example/report";
  const titled = (look: "title" | "title-regex", value: string, profile = HOME): Rule => ({
    ...rule("title", { profile }),
    conditions: [{ look, value }],
  });
  const waiting = { ...left, fromApp: false, arrival: { asked: ACME, at: NOON } };

  async function changeTitle(title: string): Promise<void> {
    titles.set(ACME, title);
    // Chrome tells of a new title with the same event as sound.
    await pretend.person.sound(pretend.tabs().find(({ url }) => url === ACME)!.tabId, true);
  }

  test.each([
    ["title", "quarterly", ""],
    ["title", "quarterly", PLACEHOLDER],
    ["title-regex", "^Quarterly", ""],
    ["title-regex", "^Quarterly", PLACEHOLDER],
  ] as const)("waits when a %s rule needs %s and the title is %j", async (look, value, none) => {
    await connect({ rules: [titled(look, value)] });
    titles.set(ACME, none);
    await pretend.person.fromApp(ACME);
    expect(asked()).toEqual([]);
    expect(await records(ACME)).toEqual([waiting]);

    await changeTitle("Quarterly report");
    expect(asked()).toEqual([[HOME, ACME]]);
    await answer("done");
    expect(urls()).toEqual([BIRCH]);
  });

  test("stays once its title has come and no rule matches it", async () => {
    await connect({ rules: [titled("title", "quarterly")] });
    titles.set(ACME, PLACEHOLDER);
    await pretend.person.fromApp(ACME);
    expect(await records(ACME)).toEqual([waiting]);
    await changeTitle("Invoices");
    expect(await records(ACME)).toEqual([left]);
    expect(asked()).toEqual([]);
  });

  test("stays after 10 seconds without a title, even if one comes later", async () => {
    await connect({ rules: [titled("title", "quarterly")] });
    titles.set(ACME, PLACEHOLDER);
    await pretend.person.fromApp(ACME);
    await pretend.tick(9_999);
    expect(await records(ACME)).toEqual([waiting]);
    await pretend.tick(1);
    expect(await records(ACME)).toEqual([left]);

    await changeTitle("Quarterly report");
    expect(asked()).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
  });

  test.each(["", PLACEHOLDER])(
    "waits at the title %j when a lower rule matches, and the title rule above it wins",
    async (none) => {
      const rules = [titled("title", "quarterly", FREELANCE), acmeGoesHome];
      await connect({ rules }, [freelance, home]);
      titles.set(ACME, none);
      await pretend.person.fromApp(ACME);
      await pretend.tick(9_999);
      expect(asked()).toEqual([]);
      expect(await records(ACME)).toEqual([waiting]);

      await changeTitle("Quarterly report");
      expect(asked()).toEqual([[FREELANCE, ACME]]);
    },
  );

  test("goes where a lower rule says after 10 seconds without a title", async () => {
    const rules = [titled("title", "report", FREELANCE), acmeGoesHome];
    await connect({ rules }, [freelance, home]);
    titles.set(ACME, PLACEHOLDER);
    await pretend.person.fromApp(ACME);
    await pretend.tick(9_999);
    expect(asked()).toEqual([]);
    await pretend.tick(1);
    expect(asked()).toEqual([[HOME, ACME]]);
  });

  describe.each([
    ["title", "report"],
    ["title-regex", "^acme"],
  ] as const)("when a %s rule needs %s, which only the address has", (look, value) => {
    test("stays once its title has come", async () => {
      await connect({ rules: [titled(look, value)] });
      titles.set(ACME, PLACEHOLDER);
      await pretend.person.fromApp(ACME);
      expect(await records(ACME)).toEqual([waiting]);
      await changeTitle("Invoices");
      expect(await records(ACME)).toEqual([left]);
      expect(asked()).toEqual([]);
    });

    test("stays after 10 seconds without a title", async () => {
      await connect({ rules: [titled(look, value)] });
      titles.set(ACME, PLACEHOLDER);
      await pretend.person.fromApp(ACME);
      await pretend.tick(10_000);
      expect(await records(ACME)).toEqual([left]);
      expect(asked()).toEqual([]);
    });
  });

  test("isn't sent as a page the person opened after the decision", async () => {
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
});

describe("a link that needn't wait for its title", () => {
  const titleRule: Rule = {
    ...rule("title", { profile: FREELANCE }),
    conditions: [{ look: "title", value: "quarterly" }],
  };

  test("goes at once when the rule that looks at the title names no profile", async () => {
    const pins: Rule = { ...titleRule, then: { pin: true } };
    await connect({ rules: [pins, acmeGoesHome] }, [freelance, home]);
    titles.set(ACME, "");
    await pretend.person.fromApp(ACME);
    expect(asked()).toEqual([[HOME, ACME]]);
  });

  test("stays at once when the helper is missing", async () => {
    await begin({ rules: [titleRule], helper: "not-installed" });
    titles.set(ACME, "");
    await pretend.person.fromApp(ACME);
    expect(await records(ACME)).toEqual([left]);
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
    await pretend.person.go((await chromeTabs.unloadTab(pretend.tabs()[1]!.tabId))!);
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect((await recordOf(ACME))?.fromApp).toBe(false);
  });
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
