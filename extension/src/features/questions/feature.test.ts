import { newShared, readRules, type Rule } from "@layby/shared";
import type { Expected, OtherProfile, Result, ToHelper } from "@layby/shared/protocol";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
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
import { liveTabs, unloadTab } from "../../chrome/tabs";
import { loadWatch } from "../../chrome/watch";
import { startFeatures } from "../../testing/features";
import { Settings } from "../../entrypoints/rules/Settings";
import { createKeeper } from "../../tabs/keeper";
import type { CardAnswer } from "../../tabs/messages";
import type { SavedTab } from "../../tabs/saved-tab";
import * as settingsView from "../../tabs/useSettings";
import * as tabsView from "../../tabs/useTabs";
import { type PretendChrome, type PretendTab, pretendChrome } from "../../testing/pretend-chrome";
import { questionsFeature } from "./feature";

// Server rendering skips effects. Run the page's effects until it consumes the address.
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useSyncExternalStore: (_subscribe: unknown, read: () => unknown) => read(),
  useEffect(effect: () => void) {
    if (globalThis.location?.hash) effect();
  },
}));

const MINUTE = 60_000;
const NOON = Date.UTC(2026, 11, 29, 12);
/** Layby asks nothing in the 10 seconds after Chrome starts. */
const LATER = NOON + 10_000;
const ACME = "https://acme.example/report";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/signed-in";
const HERE = "8f99b72f-9218-42bf-9876-cb7579adb5a9";
const HOME = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";
const FREELANCE = "b1a62452-89df-4450-843c-4e4f82a57864";
const home: OtherProfile = { id: HOME, name: "Home", here: true };
const freelance: OtherProfile = { id: FREELANCE, name: "Freelance", here: false };
const others = [
  { id: HOME, name: "Home" },
  { id: FREELANCE, name: "Freelance" },
];
const acmeGoesHome: Rule = {
  id: "acme",
  when: "link",
  any: false,
  conditions: [{ look: "site", value: "acme.example" }],
  then: { profile: HOME },
};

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
  vi.unstubAllGlobals();
  expect(unexpected).toEqual([]);
  expect(beforeSaving).toBeNull();
});

function expectLogged(...texts: string[]): void {
  expect(logged.mock.calls.map(([text]) => text)).toEqual(texts);
  logged.mockClear();
}

const start = () => pretend.start(() => startFeatures());
const welcome = (profiles = [home, freelance], expected: Expected[] = []) =>
  pretend.helper.say({
    type: "welcome",
    protocol: 1,
    others: profiles,
    shared: null,
    expect: expected,
  });

/** Links are on and the helper answers. Chrome started more than 10 seconds ago. */
async function begin({
  access = true,
  rules = [] as Rule[],
  tabs = [{ url: BIRCH }] as PretendTab[],
} = {}): Promise<void> {
  pretend = pretendChrome({ now: NOON, windows: [tabs] });
  pretend.pageAccess(access);
  pretend.helper.is("here");
  const shared = { ...newShared(), changedAt: 1, members: [HERE], rules };
  await saveSettings({ version: 1, installedAt: NOON, profileId: HERE, linksOn: true, shared });
  await start();
  await welcome();
  await pretend.tick(LATER - NOON);
}

type Message<Type extends ToHelper["type"]> = Extract<ToHelper, { type: Type }>;
const said = <Type extends ToHelper["type"]>(type: Type) =>
  pretend.helper.received().filter((message): message is Message<Type> => message.type === type);
const reply = (result: Result) =>
  pretend.helper.say({ type: "answer", requestId: said("open")[0]!.requestId, result });

const urls = () => pretend.tabs().map(({ url }) => url);
const idOf = (url: string) => pretend.tabs().find((tab) => tab.url === url)!.tabId;
const open = async () => (await openStore()).open();
const recordOf = async (url: string) => (await open()).find((tab) => tab.url === url);
const questionOn = async (url: string) => (await recordOf(url))?.question;
const closed = async () => (await openStore()).closed();
const savedRules = async () => (await loadSettings(0)).shared.rules;
const kinds = () => pretend.cards().map(({ card }) => card.kind);

/** Answers in the popup, which waits for no card. */
async function press(url: string, answer: CardAnswer) {
  const { key } = (await recordOf(url))!;
  const answered = ask({ do: "card", key, answer });
  await pretend.settle();
  return answered;
}

async function lookAgain(): Promise<void> {
  await ask({ do: "look" });
  await pretend.settle();
}

/** Another profile sends a page here because of its card. */
async function receive(url = ACME): Promise<void> {
  const requestId = crypto.randomUUID();
  await pretend.helper.say({ type: "open", requestId, from: HOME, url, reason: "card" });
}

describe("a page the browser unloads", () => {
  /** Unloads the link's tab from behind, then comes back to it. */
  async function unloadAndReturn(): Promise<void> {
    await pretend.person.go(idOf(BIRCH));
    await unloadTab(idOf(ACME));
    await pretend.settle();
    await pretend.person.go(idOf(ACME));
  }

  test("keeps its unanswered question, which can still move it", async () => {
    await begin({ access: false });
    await pretend.person.fromApp(ACME);
    await unloadAndReturn();
    expect(await questionOn(ACME)).toMatchObject({ kind: "wrong", url: ACME, asked: ACME });
    expect(pretend.badge(idOf(ACME))).toBe("•");

    const answering = press(ACME, { move: HOME });
    await pretend.settle();
    await reply("done");
    expect(await answering).toMatchObject({ ok: true });
    expect(urls()).toEqual([BIRCH]);
  });

  test("shows a card that waits for an answer again", async () => {
    await begin();
    await pretend.person.fromApp(ACME, { title: "You need access" });
    await unloadAndReturn();
    expect(kinds()).toEqual(["wrong", "wrong"]);
    expect(pretend.cardOn(idOf(ACME))?.kind).toBe("wrong");
  });

  test("still loses the question to another page opened at the same address", async () => {
    await begin({ access: false });
    const tabId = await pretend.person.fromApp(ACME);
    await unloadAndReturn();
    await pretend.person.navigate(idOf(ACME), ACME);
    expect(tabId).not.toBe(idOf(ACME));
    expect(await questionOn(ACME)).toBeUndefined();
  });
});

describe('where "Wrong profile?" is asked', () => {
  async function choose(change: { ask?: "card" | "icon" | "never"; otherLink?: string }) {
    const settings = await loadSettings(NOON);
    const { otherLink, ...local } = change;
    await saveSettings({ ...settings, ...local, shared: { ...settings.shared, otherLink } });
  }

  test("on the icon, when that's chosen, though the page could show a card", async () => {
    await begin();
    await choose({ ask: "icon" });
    const tabId = await pretend.person.fromApp(ACME);
    expect(pretend.cards()).toEqual([]);
    expect(pretend.badge(tabId)).toBe("•");
    expect(await questionOn(ACME)).toMatchObject({ kind: "wrong" });
  });

  test("nowhere, when never is chosen", async () => {
    await begin();
    await choose({ ask: "never" });
    const tabId = await pretend.person.fromApp(ACME);
    expect(pretend.cards()).toEqual([]);
    expect(pretend.badge(tabId)).toBe("");
    expect(await questionOn(ACME)).toBeUndefined();
  });

  test("a question already waiting goes once never is chosen", async () => {
    await begin({ access: false });
    const tabId = await pretend.person.fromApp(ACME);
    expect(pretend.badge(tabId)).toBe("•");
    await choose({ ask: "never" });
    await lookAgain();
    expect(await questionOn(ACME)).toBeUndefined();
    expect(pretend.badge(tabId)).toBe("");
  });

  test("not in the home of other links for a page it can open", async () => {
    await begin();
    await choose({ otherLink: HERE });
    const tabId = await pretend.person.fromApp(ACME, { title: "Quarterly report" });
    expect(pretend.cards()).toEqual([]);
    expect(pretend.badge(tabId)).toBe("");
    expect(await questionOn(ACME)).toBeUndefined();
  });

  test("in the home of other links for a page it can't open", async () => {
    await begin();
    await choose({ otherLink: HERE });
    const tabId = await pretend.person.fromApp(ACME, { title: "You need access" });
    expect(pretend.cards()).toMatchObject([{ tabId, card: { kind: "wrong", stays: true } }]);
  });

  test("still for a link whose rule's profile has gone, whatever other links do", async () => {
    await begin({ rules: [{ ...acmeGoesHome, then: { profile: "gone" } }] });
    await choose({ otherLink: HERE });
    const tabId = await pretend.person.fromApp(ACME, { title: "Quarterly report" });
    expect(pretend.cards()).toMatchObject([{ tabId, card: { kind: "wrong" } }]);
  });
});

describe("with website access, a question", () => {
  test("is a card on its page, shown once", async () => {
    await begin();
    const tabId = await pretend.person.fromApp(ACME);
    const { key } = (await recordOf(ACME))!;
    const card = { key, kind: "wrong", here: "", others, to: HOME, stays: false };
    expect(pretend.cards()).toEqual([{ tabId, card }]);
    expect(await questionOn(ACME)).toEqual({
      kind: "wrong",
      url: ACME,
      asked: ACME,
      at: LATER,
      to: HOME,
      shown: true,
      documentId: expect.any(String),
    });
    expect(pretend.badge(tabId)).toBe("");

    await lookAgain();
    pretend.stop();
    await start();
    await welcome();
    expect(pretend.cards()).toHaveLength(1);
  });

  test("stays on the page after a fragment change and can still move it", async () => {
    await begin();
    const tabId = await pretend.person.fromApp(ACME);
    const address = ACME + "#details";
    await pretend.person.navigate(tabId, address);
    expect(await questionOn(address)).toMatchObject({ url: address, asked: ACME, shown: true });
    expect(pretend.cardOn(tabId)?.kind).toBe("wrong");

    const answering = pretend.answerCard(tabId, { move: HOME });
    await pretend.settle();
    expect(said("open")).toMatchObject([{ url: ACME, reason: "card" }]);
    await reply("done");
    expect(await answering).toMatchObject({ ok: true });
    expect(urls()).toEqual([BIRCH]);
  });

  test("can be dismissed even when the record that it was shown failed to save", async () => {
    await begin();
    beforeSaving = {
      a: (tab) => tab.state === "open" && !!tab.question?.shown,
      act: () => pretend.fail("save"),
    };
    const tabId = await pretend.person.fromApp(ACME);
    expectLogged("Layby couldn't save that it asked about a link.");
    expect(pretend.cardOn(tabId)?.kind).toBe("wrong");
    expect(await press(ACME, "gone")).toMatchObject({ ok: true });
    expect(pretend.cardOn(tabId)).toBeUndefined();
  });

  test("disappears when answered in the popup", async () => {
    await begin();
    await receive();
    const tabId = idOf(ACME);
    expect(pretend.cardOn(tabId)?.kind).toBe("moved");
    expect(await press(ACME, "once")).toMatchObject({ ok: true });
    expect(pretend.cardOn(tabId)).toBeUndefined();
  });

  test("marks the icon when the page refuses the card, which isn't tried again", async () => {
    await begin();
    pretend.fail("scripting.executeScript");
    const tabId = await pretend.person.fromApp(ACME);
    await lookAgain();
    expect(pretend.cards()).toEqual([]);
    expect(pretend.badge(tabId)).toBe("•");
    expect(await questionOn(ACME)).toMatchObject({ kind: "wrong" });
    expect((await questionOn(ACME))?.shown).toBeUndefined();
  });

  /** Two links wait for the helper, so the first is behind the second when it's asked about. */
  async function askBehind(): Promise<number> {
    await begin();
    await pretend.helper.end();
    await pretend.tick(MINUTE);
    const behind = await pretend.person.fromApp(ACME);
    await pretend.person.fromApp(CEDAR);
    await welcome();
    expect(pretend.cards().map(({ tabId }) => tabId)).toEqual([idOf(CEDAR)]);
    return behind;
  }

  test("behind another tab waits until the person is there", async () => {
    const behind = await askBehind();
    await pretend.tick(MINUTE);
    await pretend.person.go(behind);
    expect(pretend.cards().map(({ tabId }) => tabId)).toEqual([idOf(CEDAR), behind]);
    expect(pretend.badge(behind)).toBe("");
  });

  test("older than a minute only marks the icon", async () => {
    const behind = await askBehind();
    await pretend.tick(MINUTE + 1);
    await pretend.person.go(behind);
    expect(pretend.cards()).toHaveLength(1);
    expect(pretend.badge(behind)).toBe("•");
  });

  test.each(["before", "after"] as const)(
    "is still shown when Layby's code stops %s giving it to the page",
    async (when) => {
      await begin();
      pretend.stopAt("scripting.executeScript", when);
      const tabId = await pretend.person.fromApp(ACME);
      expect(pretend.cards()).toEqual([]);
      await start();
      expect(pretend.cards()).toMatchObject([{ tabId, card: { kind: "wrong", others } }]);
      expect((await questionOn(ACME))?.shown).toBe(true);
    },
  );
});

describe("without website access", () => {
  test("a question marks the icon on its tab, and is there for the popup", async () => {
    await begin({ access: false });
    const tabId = await pretend.person.fromApp(ACME);
    expect(pretend.cards()).toEqual([]);
    expect(pretend.badge(tabId)).toBe("•");
    expect(pretend.badge(idOf(BIRCH))).toBe("");
    expect(await questionOn(ACME)).toEqual({
      kind: "wrong",
      url: ACME,
      asked: ACME,
      at: LATER,
      to: HOME,
      documentId: expect.any(String),
    });
  });

  test("the popup can move the clicked address after the page rewrites its address", async () => {
    await begin({ access: false });
    const tabId = await pretend.person.fromApp(ACME);
    const address = ACME + "?section=4";
    pretend.stop();
    await start();
    await welcome();
    await pretend.person.rewrite(tabId, address);
    expect(await questionOn(address)).toMatchObject({ url: address, asked: ACME });
    expect(pretend.badge(tabId)).toBe("•");

    const { key } = (await recordOf(address))!;
    const answering = ask({ do: "card", key, answer: { move: HOME } });
    await pretend.settle();
    expect(said("open")).toMatchObject([{ url: ACME, reason: "card" }]);
    await reply("done");
    expect(await answering).toMatchObject({ ok: true });
    expect(urls()).toEqual([BIRCH]);
  });

  test("a new page at the very same address clears the question", async () => {
    await begin({ access: false });
    const tabId = await pretend.person.fromApp(ACME);
    await pretend.person.navigate(tabId, ACME);
    expect(await questionOn(ACME)).toBeUndefined();
    expect(pretend.badge(tabId)).toBe("");
  });

  test("a link rule still sends", async () => {
    await begin({ access: false, rules: [acmeGoesHome] });
    await pretend.person.fromApp(ACME);
    expect(said("open")).toMatchObject([{ to: HOME, url: ACME, reason: "rule" }]);
    await reply("done");
    expect(urls()).toEqual([BIRCH]);
  });

  test("the question and its mark go when the tab leaves the page", async () => {
    await begin({ access: false });
    const tabId = await pretend.person.fromApp(ACME);
    await pretend.person.navigate(tabId, CEDAR);
    expect(await questionOn(CEDAR)).toBeUndefined();
    expect(pretend.badge(tabId)).toBe("");
    await pretend.person.back(tabId);
    expect(await questionOn(ACME)).toBeUndefined();
  });

  test("the mark goes when no other profile is left to move to", async () => {
    await begin({ access: false });
    const tabId = await pretend.person.fromApp(ACME);
    await pretend.helper.say({ type: "others", others: [] });
    await lookAgain();
    expect(pretend.badge(tabId)).toBe("");
  });

  test.each(["once", "gone"] as const)("the mark goes with the answer %s", async (answer) => {
    await begin({ access: false });
    await receive();
    expect(pretend.badge(idOf(ACME))).toBe("•");
    expect(await press(ACME, answer)).toEqual({ ok: true, undo: null });
    expect(pretend.badge(idOf(ACME))).toBe("");
    expect(await questionOn(ACME)).toBeUndefined();
    expect(await savedRules()).toEqual([]);
  });
});

describe("Move", () => {
  test("sends the clicked address as a card, and closes the tab once it's there", async () => {
    await begin();
    const tabId = await pretend.person.fromApp(ACME, { leadsTo: CEDAR });
    const answering = pretend.answerCard(tabId, { move: FREELANCE });
    await pretend.settle();
    expect(said("open")).toEqual([
      { type: "open", requestId: expect.any(String), to: FREELANCE, url: ACME, reason: "card" },
    ]);
    expect(urls()).toEqual([BIRCH, CEDAR]);
    await reply("done");
    const answer = await answering;
    expect(answer).toEqual({ ok: true, undo: expect.any(String) });
    expect(urls()).toEqual([BIRCH]);
    expect(await closed()).toMatchObject([
      { url: CEDAR, why: { kind: "moved", to: FREELANCE, name: "Freelance" } },
    ]);

    await ask({ do: "undo", id: (answer as { undo: string }).undo });
    await pretend.settle();
    expect(urls()).toEqual([BIRCH, CEDAR]);
    expect(await questionOn(CEDAR)).toBeUndefined();
  });

  test.each<[Result, string]>([
    ["refused", "refused"],
    ["no-such-profile", "no-answer"],
    ["cannot-start", "no-answer"],
    ["no-answer", "no-answer"],
  ])("leaves the tab and the question when the answer is %s", async (result, problem) => {
    await begin();
    const tabId = await pretend.person.fromApp(ACME);
    const answering = pretend.answerCard(tabId, { move: HOME });
    await pretend.settle();
    await reply(result);
    expect(await answering).toEqual({ ok: false, problem });
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await questionOn(ACME)).toMatchObject({ kind: "wrong", url: ACME });
    expect(await closed()).toEqual([]);
  });

  test("leaves the tab when the helper stops before the answer", async () => {
    await begin();
    const tabId = await pretend.person.fromApp(ACME);
    const answering = pretend.answerCard(tabId, { move: HOME });
    await pretend.settle();
    await pretend.helper.end();
    expect(await answering).toEqual({ ok: false, problem: "no-answer" });
    expect(await pretend.answerCard(tabId, { move: HOME })).toEqual({
      ok: false,
      problem: "no-helper",
    });
    expect(urls()).toEqual([BIRCH, ACME]);
  });

  test("leaves the tab when the person has gone to another page meanwhile", async () => {
    await begin();
    const tabId = await pretend.person.fromApp(ACME);
    const answering = pretend.answerCard(tabId, { move: HOME });
    await pretend.settle();
    await pretend.person.navigate(tabId, CEDAR);
    await reply("done");
    expect(await answering).toEqual({ ok: false, problem: "changed" });
    expect(urls()).toEqual([BIRCH, CEDAR]);
  });

  test("sends nothing when it can't be saved", async () => {
    await begin();
    const tabId = await pretend.person.fromApp(ACME);
    beforeSaving = {
      a: (tab) => tab.state === "open" && !!tab.sending,
      act: () => pretend.fail("save"),
    };
    expect(await pretend.answerCard(tabId, { move: HOME })).toEqual({
      ok: false,
      problem: "failed",
    });
    expectLogged("Layby couldn't card.");
    expect(said("open")).toEqual([]);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await questionOn(ACME)).toMatchObject({ kind: "wrong" });
  });

  test("leaves the tab and the question when Layby's code stops before the answer", async () => {
    await begin();
    const tabId = await pretend.person.fromApp(ACME);
    const answering = pretend.answerCard(tabId, { move: HOME });
    await pretend.settle();
    pretend.stop();
    await expect(answering).rejects.toThrow("message channel closed");
    await start();
    await welcome();
    await reply("done");
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await questionOn(ACME)).toMatchObject({ kind: "wrong" });
    expect(said("open")).toHaveLength(1);
  });
});

describe("a page another profile's card sent here", () => {
  test("isn't asked about until its page has started", async () => {
    await begin();
    await pretend.person.open(ACME);
    const tab = (await recordOf(ACME))!;
    const question = { kind: "moved", url: ACME, at: LATER } as const;
    const shown = (await liveTabs()).find(({ tabId }) => tabId === tab.tabId)!;
    const { shared } = await loadSettings(0);
    const given = {
      keeper: await createKeeper(),
      saved: [{ ...tab, question }],
      live: [{ ...shown, pendingUrl: ACME }],
      settings: await loadSettings(0),
      rules: readRules(shared, true),
      watch: { awakeSince: NOON, editedAt: NOON, dueAt: null },
      now: LATER,
      draggedGroups: [],
    };
    expect(await questionsFeature.round!(given)).toBe(false);
    await pretend.settle();
    expect(pretend.cards()).toEqual([]);
    expect(pretend.badge(tab.tabId)).toBe("");

    expect(await questionsFeature.round!({ ...given, live: [shown] })).toBe(true);
    expect(await questionOn(ACME)).toEqual({
      ...question,
      asked: ACME,
      documentId: expect.any(String),
    });
  });

  test("asks whether to do that every time", async () => {
    await begin();
    await receive();
    const { key, tabId } = (await recordOf(ACME))!;
    expect(pretend.cards()).toEqual([{ tabId, card: { key, kind: "moved", here: "" } }]);
    expect(await questionOn(ACME)).toEqual({
      kind: "moved",
      url: ACME,
      asked: ACME,
      at: LATER,
      shown: true,
      documentId: expect.any(String),
    });
  });

  test.each([true, false])("Edit rule opens the saved rule with links on: %s", async (linksOn) => {
    await begin({ rules: [acmeGoesHome] });
    if (!linksOn) await ask({ do: "links", on: false });
    await receive();
    const tabId = idOf(ACME);
    const answer = await pretend.answerCard(tabId, "always");
    expect(answer).toEqual({ ok: true, undo: expect.any(String) });
    const [rule, ...rest] = await savedRules();
    expect(rule).toEqual({
      id: expect.any(String),
      when: "link",
      any: false,
      conditions: [
        { look: "address", value: "acme.example/report", example: "acme.example/report" },
      ],
      then: { profile: HERE },
    });
    expect(rest).toEqual([acmeGoesHome]);
    expect(said("share").at(-1)?.shared.value).toMatchObject({ rules: [rule, acmeGoesHome] });
    expect(kinds()).toEqual(["moved", "rule-saved"]);
    expect(await questionOn(ACME)).toMatchObject({ kind: "rule-saved", rule: rule!.id });

    expect(await pretend.answerCard(tabId, "edit-rule")).toEqual({ ok: true, undo: null });
    const page = pretend.tabs().find(({ active }) => active)!.url;
    expect(page).toMatch(/\/rules\.html#/);
    const location = new URL(page);
    expect(new URLSearchParams(location.hash.slice(1)).get("rule")).toBe(rule!.id);
    vi.stubGlobal("location", location);
    vi.stubGlobal("history", { replaceState: () => (location.hash = "") });
    vi.spyOn(settingsView, "useSettings").mockReturnValue({
      status: "ready",
      settings: await loadSettings(0),
      watch: await loadWatch(LATER),
    });
    vi.spyOn(tabsView, "useTabs").mockReturnValue({
      status: "ready",
      open: await open(),
      duplicates: new Set(),
      closedCount: 0,
      snoozed: [],
      currentTabId: null,
    });
    const html = renderToStaticMarkup(createElement(Settings));
    expect(html).not.toContain(`data-rule="${rule!.id}"`);
    expect(html).toContain(">acme.example</button>");
    expect(html).toContain(">report</button>");
    if (linksOn) expect(html).toContain('data-rule="acme"');
    else {
      expect(html).toContain('role="switch" aria-checked="false"');
      expect(html).not.toContain('data-rule="acme"');
    }
    expect((await loadSettings(0)).linksOn).toBe(linksOn);
    expect(await questionOn(ACME)).toBeUndefined();
  });

  test("with the rule undone, has nothing left to edit", async () => {
    await begin();
    await receive();
    const answer = await press(ACME, "always");
    const tabId = idOf(ACME);
    expect(pretend.cardOn(tabId)?.kind).toBe("rule-saved");
    await ask({ do: "undo", id: (answer as { undo: string }).undo });
    await pretend.settle();
    expect(pretend.cardOn(tabId)).toBeUndefined();
    expect(await savedRules()).toEqual([]);
    expect(await questionOn(ACME)).toBeUndefined();
  });

  test("Just this once saves no rule, and doesn't ask again", async () => {
    await begin();
    await receive();
    expect(await pretend.answerCard(idOf(ACME), "once")).toEqual({ ok: true, undo: null });
    await lookAgain();
    expect(await savedRules()).toEqual([]);
    expect(await questionOn(ACME)).toBeUndefined();
    expect(kinds()).toEqual(["moved"]);
  });

  test("keeps the moved question after a rewrite and saves a rule for the clicked address", async () => {
    await begin();
    await receive();
    const tabId = idOf(ACME);
    const address = ACME + "?section=4";
    await pretend.person.rewrite(tabId, address);
    expect(await questionOn(address)).toMatchObject({ kind: "moved", url: address, asked: ACME });
    expect(await pretend.answerCard(tabId, "always")).toMatchObject({ ok: true });
    expect(await savedRules()).toMatchObject([{ conditions: [{ value: "acme.example/report" }] }]);
  });

  test("still asks when it led to another page, and Always means the clicked address", async () => {
    await begin();
    const requestId = crypto.randomUUID();
    await pretend.helper.say({ type: "expect", requestId, from: HOME, url: ACME, reason: "card" });
    const tabId = await pretend.person.fromApp(ACME, { leadsTo: CEDAR });
    expect(await questionOn(CEDAR)).toEqual({
      kind: "moved",
      url: CEDAR,
      asked: ACME,
      at: LATER,
      shown: true,
      documentId: expect.any(String),
    });
    await pretend.answerCard(tabId, "always");
    expect(await savedRules()).toMatchObject([{ conditions: [{ value: "acme.example/report" }] }]);
    expect(await questionOn(CEDAR)).toMatchObject({ kind: "rule-saved", url: CEDAR });

    await pretend.person.navigate(tabId, BIRCH);
    expect((await open()).filter((tab) => tab.question)).toEqual([]);
  });

  test("keeps asking when the rule can't be saved", async () => {
    await begin();
    await receive();
    pretend.fail("storage.set");
    expect(await press(ACME, "always")).toEqual({ ok: false, problem: "not-saved" });
    expectLogged("Layby couldn't do what a page asked.");
    expect(await savedRules()).toEqual([]);
    expect(await questionOn(ACME)).toMatchObject({ kind: "moved" });
  });

  const isRuleSaved = (tab: SavedTab) =>
    tab.state === "open" && tab.question?.kind === "rule-saved";

  test("has one rule after Always is pressed again because the first press failed", async () => {
    await begin();
    await receive();
    beforeSaving = { a: isRuleSaved, act: () => pretend.fail("save") };
    expect(await press(ACME, "always")).toEqual({ ok: false, problem: "not-saved" });
    expect(pretend.cardOn(idOf(ACME))?.kind).toBe("moved");
    expectLogged("Layby couldn't do what a page asked.");
    expect(await press(ACME, "always")).toMatchObject({ ok: true });
    expect(await savedRules()).toHaveLength(1);
    expect(await questionOn(ACME)).toMatchObject({ kind: "rule-saved" });
  });

  test.each([
    ["before", "moved"],
    ["after", "rule-saved"],
  ] as const)("a stop %s the answer is saved leaves the question %s", async (when, kind) => {
    await begin();
    await receive();
    beforeSaving = { a: isRuleSaved, act: () => pretend.stopAt("save", when) };
    expect(await press(ACME, "always")).toEqual({ ok: false, problem: "failed" });
    await start();
    await welcome();
    expect(await questionOn(ACME)).toMatchObject({ kind });
    expect(await savedRules()).toHaveLength(1);
  });
});

describe("a page that was already open", () => {
  /** Clicks a link to a page that's open, which asks about a second copy. */
  async function goThere(): Promise<number> {
    await begin({ tabs: [{ url: ACME }, { url: BIRCH, active: true }] });
    await pretend.person.fromApp(ACME);
    const tabId = idOf(ACME);
    const { key } = (await recordOf(ACME))!;
    expect(pretend.cards()).toEqual([{ tabId, card: { key, kind: "open-already" } }]);
    return tabId;
  }

  test("opens again in front with Open another copy, and both stay", async () => {
    const first = await goThere();
    expect(await pretend.answerCard(first, "another-copy")).toEqual({ ok: true, undo: null });
    expect(pretend.cardOn(first)).toBeUndefined();
    await pretend.tick(MINUTE);
    expect(urls()).toEqual([ACME, BIRCH, ACME]);
    const copies = (await open()).filter((tab) => tab.url === ACME);
    expect(copies).toHaveLength(2);
    expect(copies.map(({ question, askedForCopy }) => [question, askedForCopy])).toEqual([
      [undefined, true],
      [undefined, true],
    ]);
    expect(pretend.tabs()[2]!.active).toBe(true);
  });

  test("has a copy that no rule sends away, and that a later click doesn't close", async () => {
    const first = await goThere();
    await ask({ do: "edit", edit: { type: "save-rule", rule: acmeGoesHome } });
    await pretend.answerCard(first, "another-copy");
    expect(said("open")).toEqual([]);
    const copy = pretend.tabs()[2]!.tabId;

    await ask({ do: "edit", edit: { type: "delete-rule", id: acmeGoesHome.id } });
    await pretend.person.fromApp(ACME);
    expect(pretend.tabs().map(({ tabId, url }) => [tabId, url])).toEqual([
      [first, ACME],
      [idOf(BIRCH), BIRCH],
      [copy, ACME],
    ]);
  });

  test("keeps its question when Chrome can't open a copy during a drag", async () => {
    const first = await goThere();
    pretend.drag(true);
    expect(await pretend.answerCard(first, "another-copy")).toEqual({
      ok: false,
      problem: "dragging",
    });
    pretend.drag(false);
    expect(urls()).toEqual([ACME, BIRCH]);
    expect(await questionOn(ACME)).toMatchObject({ kind: "open-already" });
  });
});

describe("an answer does nothing", () => {
  test("when a page sends it for another tab", async () => {
    await begin();
    await pretend.person.fromApp(ACME);
    const { key } = (await recordOf(ACME))!;
    const before = await open();
    for (const answer of [{ move: HOME }, "gone"] as const) {
      const sent = pretend.sendFrom(idOf(BIRCH), { do: "card", key, answer });
      await pretend.settle();
      expect(await sent).toEqual({ ok: false, problem: "failed" });
    }
    expect(said("open")).toEqual([]);
    expect(await open()).toEqual(before);
  });

  test.each<[CardAnswer]>([["always"], ["once"], ["edit-rule"], ["another-copy"]])(
    "when it's %s and the question is Wrong profile?",
    async (answer) => {
      await begin();
      await pretend.person.fromApp(ACME);
      const before = await open();
      expect(await press(ACME, answer)).toEqual({ ok: false, problem: "gone" });
      expect(await open()).toEqual(before);
      expect(await savedRules()).toEqual([]);
      expect(urls()).toEqual([BIRCH, ACME]);
    },
  );

  test("when it's Move and nothing was asked", async () => {
    await begin();
    expect(await press(BIRCH, { move: HOME })).toEqual({ ok: false, problem: "gone" });
    expect(said("open")).toEqual([]);
  });

  test("when a card goes away after its question was answered", async () => {
    await begin();
    expect(await press(BIRCH, "gone")).toEqual({ ok: true, undo: null });
  });
});
