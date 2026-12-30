import { type Edit, newShared, type Rule, type Shared } from "@layby/shared";
import type { FromHelper, OtherProfile, ToHelper } from "@layby/shared/protocol";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type MockInstance,
  test,
  vi,
} from "vite-plus/test";
import { ask } from "../chrome/messages";
import { loadProfiles, saveProfiles } from "../chrome/session";
import { loadSettings, saveSettings } from "../chrome/settings";
import { openStore } from "../chrome/store";
import { orderFeature } from "../features/order/round";
import { rulesFeature } from "../features/rules/round";
import { createKeeper } from "../tabs/keeper";
import { startBackground } from "../tabs/start";
import { localArea } from "../testing/local-area";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { createProfiles } from "./profiles";
import type { useProfiles } from "./useProfiles";

const NOON = Date.UTC(2026, 11, 29, 12);
const SECOND = 1000;
const MINUTE = 60 * SECOND;
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const OTHER = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";
const home: OtherProfile = { id: OTHER, name: "Home", here: true };

const rule = (id: string, site = `${id}.example`): Rule => ({
  id,
  when: "tab",
  any: false,
  conditions: [{ look: "site", value: site }],
  then: { pin: true },
});
const rules = (prefix: string, count: number) =>
  Array.from({ length: count }, (_, i) => rule(`${prefix}${i}`));
const theirs = (rest: Partial<Shared> = {}): Shared => ({
  ...newShared(),
  changedAt: NOON + 10,
  members: [OTHER],
  ...rest,
});
const copy = (value: Shared) => ({ changedAt: value.changedAt, value });
const share = (value: Shared): FromHelper => ({ type: "share", shared: copy(value) });
const pinAcme: Edit = { type: "save-rule", rule: rule("acme") };

let pretend: PretendChrome;
let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  pretend = pretendChrome({ now: NOON, windows: [[{ url: BIRCH }, { url: ACME }]] });
  pretend.helper.is("here");
});
afterEach(() => {
  pretend.remove();
  const unexpected = logged.mock.calls;
  logged.mockRestore();
  expect(unexpected).toEqual([]);
});

const start = () => pretend.start(() => startBackground([rulesFeature, orderFeature]));
const welcome = (shared: Shared | null = null, others = [home]) =>
  pretend.helper.say({
    type: "welcome",
    protocol: 1,
    others,
    shared: shared && copy(shared),
    expect: [],
  });
async function connect(shared: Shared | null = null): Promise<void> {
  await start();
  await welcome(shared);
}
async function edit(change: Edit): Promise<string | null> {
  const answer = await ask({ do: "edit", edit: change });
  await pretend.settle();
  if (!answer.ok) throw new Error(`The edit failed: ${answer.problem}.`);
  return answer.undo;
}

type Hello = Extract<ToHelper, { type: "hello" }>;
const hellos = () =>
  pretend.helper.received().filter((message): message is Hello => message.type === "hello");
const sent = () =>
  pretend.helper
    .received()
    .flatMap((message) => (message.type === "share" ? [message.shared.value as Shared] : []));
const settings = () => loadSettings(0);
const shared = async () => (await settings()).shared;
const pinned = () =>
  pretend
    .tabs()
    .filter((tab) => tab.pinned)
    .map((tab) => tab.url);
const mark = async () => (await localArea().get("helper.mark"))["helper.mark"];

describe("saying hello", () => {
  test("gives the saved id and mark, and no rules before the first edit", async () => {
    await start();
    const { profileId } = await settings();
    expect(profileId).toEqual(expect.any(String));
    expect(pretend.helper.received()).toEqual([
      {
        type: "hello",
        protocol: 1,
        profile: { id: profileId, name: "Unnamed profile" },
        mark: await mark(),
        shared: null,
        version: "2.0.0",
      },
    ]);
  });

  test("keeps the id and makes a new mark on every start", async () => {
    await start();
    await start();
    const [first, second] = hellos();
    expect(second?.profile.id).toBe(first?.profile.id);
    expect(second?.mark).not.toBe(first?.mark);
    expect(await mark()).toBe(second?.mark);
  });

  test("comes after the mark is saved, which the helper reads as it starts", async () => {
    pretend.stopAt("helper.connect", "before");
    await start();
    expect(hellos()).toEqual([]);
    expect(await mark()).toEqual(expect.any(String));
  });

  test("carries rules made in version 1, as this profile's own", async () => {
    const mine = { ...newShared(), changedAt: 100, rules: rules("h", 2) };
    await saveSettings({ version: 1, installedAt: 0, shared: mine });
    await start();
    const [hello] = hellos();
    expect(hello?.shared).toEqual(copy({ ...mine, members: [hello!.profile.id] }));
  });

  test("doesn't happen when the id can't be saved, and does at the next start", async () => {
    const realSet = localArea().set.bind(localArea());
    const set = vi.spyOn(localArea(), "set").mockImplementation(async (items: object) => {
      if ("settings" in items && (items.settings as { profileId?: string }).profileId) {
        throw new Error("The disk is full.");
      }
      return realSet(items);
    });
    await start();
    expect(hellos()).toEqual([]);
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockClear();
    set.mockRestore();
    await start();
    expect(hellos()).toHaveLength(1);
  });

  test("never waits for, or is waited for by, the first comparison", async () => {
    pretend.stopAt("helper.connect", "before");
    await start();
    const open = await (await openStore()).open();
    expect(open.map((tab) => tab.url).sort()).toEqual([ACME, BIRCH]);
  });
});

describe("requests between profiles", () => {
  async function line({ hasArrival = false } = {}) {
    const keeper = await createKeeper();
    if (hasArrival) {
      const { saved } = await keeper.sync();
      await keeper.store.write({ put: [{ ...saved[0]!, arrival: { asked: ACME, at: NOON } }] });
    }
    const changed = vi.fn<() => void>();
    const profiles = createProfiles(keeper, changed);
    profiles.connect();
    await pretend.settle();
    return { profiles, changed };
  }

  const request = {
    requestId: crypto.randomUUID(),
    url: ACME,
    from: OTHER,
    reason: "rule",
  } as const;

  test("only a welcomed line sends, and answers belong to their own request", async () => {
    const { profiles } = await line();
    expect(profiles.view()).toEqual({ helper: "connecting", others: [] });
    expect(await profiles.open(OTHER, ACME, "move")).toBe("no-helper");
    await welcome();
    const first = profiles.open(OTHER, ACME, "rule");
    const second = profiles.open(OTHER, BIRCH, "move");
    const opens = pretend.helper.received().filter((message) => message.type === "open");
    const a = opens[0]!.requestId;
    const b = opens[1]!.requestId;
    expect(a).not.toBe(b);
    expect(opens).toEqual([
      { type: "open", requestId: a, to: OTHER, url: ACME, reason: "rule" },
      { type: "open", requestId: b, to: OTHER, url: BIRCH, reason: "move" },
    ]);
    await pretend.helper.say({ type: "answer", requestId: b, result: "refused" });
    await pretend.helper.say({ type: "answer", requestId: b, result: "done" });
    await pretend.helper.say({ type: "answer", requestId: a, result: "done" });
    expect(await Promise.all([first, second])).toEqual(["done", "refused"]);
  });

  test("welcome and expect wake a round with all unanswered addresses", async () => {
    const { profiles, changed } = await line();
    const next = { ...request, requestId: crypto.randomUUID(), url: BIRCH };
    await pretend.helper.say({
      type: "welcome",
      protocol: 1,
      others: [home],
      shared: null,
      expect: [request],
    });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(profiles.view()).toEqual({ helper: "here", others: [home] });
    expect(profiles.expected()).toEqual([request]);
    await pretend.helper.say({ type: "expect", ...next });
    expect(changed).toHaveBeenCalledTimes(2);
    expect(profiles.expected()).toEqual([request, next]);
    profiles.answer(request.requestId, "done");
    expect(profiles.expected()).toEqual([next]);
    expect(pretend.helper.received().slice(1)).toEqual([
      { type: "answer", requestId: request.requestId, result: "done" },
    ]);
    await pretend.helper.say({ type: "others", others: [] });
    expect(changed).toHaveBeenCalledTimes(3);
    expect(profiles.view()).toEqual({ helper: "here", others: [] });
    await pretend.helper.end();
    expect(changed).toHaveBeenCalledTimes(4);
    expect(profiles.view()).toEqual({ helper: "stopped", others: [] });
    expect(profiles.expected()).toEqual([]);
  });

  test("a failed connection wakes a round too", async () => {
    pretend.helper.is("not-installed");
    const { profiles, changed } = await line({ hasArrival: true });
    expect(profiles.view()).toEqual({ helper: "not-installed", others: [] });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(await profiles.open(OTHER, ACME, "move")).toBe("no-helper");
  });

  test("every change to the helper wakes a round while a tab's arrival is undecided", async () => {
    const { changed } = await line({ hasArrival: true });
    expect(changed).not.toHaveBeenCalled();
    await welcome();
    expect(changed).toHaveBeenCalledTimes(1);
    await pretend.helper.say({ type: "others", others: [] });
    expect(changed).toHaveBeenCalledTimes(2);
    await pretend.helper.end();
    expect(changed).toHaveBeenCalledTimes(3);
  });

  test("no change to the helper wakes a round while nothing waits for it", async () => {
    const { profiles, changed } = await line();
    await welcome();
    await pretend.helper.say({ type: "others", others: [] });
    await pretend.helper.end();
    expect(profiles.view()).toEqual({ helper: "stopped", others: [] });
    expect(changed).not.toHaveBeenCalled();
  });

  test("a failed connection wakes no round while nothing waits for it", async () => {
    pretend.helper.is("not-installed");
    const { profiles, changed } = await line();
    expect(profiles.view()).toEqual({ helper: "not-installed", others: [] });
    expect(changed).not.toHaveBeenCalled();
  });

  test("a replacement welcome releases every waiter and forgets earlier expectations", async () => {
    const { profiles } = await line();
    await welcome();
    await pretend.helper.say({ type: "expect", ...request });
    const pending = [profiles.open(OTHER, ACME, "rule"), profiles.open(OTHER, BIRCH, "move")];
    await welcome();
    expect(await Promise.all(pending)).toEqual(["no-answer", "no-answer"]);
    expect(profiles.expected()).toEqual([]);
  });
});

describe("an edit made here", () => {
  test("is saved with this profile's id, then sent as saved", async () => {
    await connect();
    await edit(pinAcme);
    const { profileId, shared: saved } = await settings();
    expect(saved.members).toEqual([profileId]);
    expect(sent()).toEqual([saved]);
  });

  test("on rules from another profile adds this one's id", async () => {
    await connect(theirs({ rules: rules("a", 1) }));
    await edit(pinAcme);
    expect((await shared()).members).toEqual([OTHER, (await settings()).profileId]);
    expect(sent()).toEqual([await shared()]);
  });

  test("is sent when it's undone", async () => {
    await connect();
    const id = await edit(pinAcme);
    await ask({ do: "undo", id: id! });
    expect(sent().map((value) => value.rules.length)).toEqual([1, 0]);
    expect(sent()[1]).toEqual(await shared());
  });

  test("is sent when it's a group dragged to another place", async () => {
    const group = (id: string) => ({ id, name: id, color: "blue" as const });
    const order = ["Trees", "Water", "other", "dormant"];
    const into = (id: string, site: string) => ({ ...rule(id, site), then: { group: id } });
    await connect(
      theirs({
        groups: [group("Trees"), group("Water")],
        rules: [into("Trees", "birch.example"), into("Water", "acme.example")],
        order,
      }),
    );
    expect(pretend.tabs().map((tab) => tab.group)).toEqual(["Trees", "Water"]);
    await pretend.person.moveGroup("Water", 0);
    await pretend.tick(MINUTE);
    expect((await shared()).order).toEqual(["Water", "Trees", "other", "dormant"]);
    expect(sent()).toEqual([await shared()]);
  });

  test("is sent at the next start when the code stops between saving and sending", async () => {
    await connect();
    const id = await edit(pinAcme);
    // Undoing saves the rules, and only then takes away the undo.
    pretend.stopAt("save", "before");
    void ask({ do: "undo", id: id! });
    await pretend.settle();
    expect(await shared()).toMatchObject({ rules: [] });
    expect(sent()).toHaveLength(1);

    await start();
    expect(hellos()[1]?.shared).toEqual(copy(await shared()));
  });

  test("while the helper is missing is saved as in version 1, and sent once it's there", async () => {
    pretend.helper.is("not-installed");
    await start();
    await edit(pinAcme);
    expect(await shared()).toEqual({ ...newShared(), changedAt: NOON, rules: [rule("acme")] });

    pretend.helper.is("here");
    expect(await ask({ do: "connect" })).toEqual({ ok: true, undo: null });
    await pretend.settle();
    const [hello] = hellos();
    expect(hello?.shared?.value).toMatchObject({
      rules: [rule("acme")],
      members: [hello?.profile.id],
    });
  });
});

describe("rules from another profile", () => {
  test("are saved, and the open tabs follow", async () => {
    await connect();
    expect(pinned()).toEqual([]);
    const value = theirs({ rules: [rule("acme")] });
    await pretend.helper.say(share(value));
    expect(await shared()).toEqual(value);
    expect(pinned()).toEqual([ACME]);
    expect(sent()).toEqual([]);
  });

  test("that changed while this profile was closed arrive with the welcome", async () => {
    await connect(theirs({ rules: [rule("acme")] }));
    expect(pinned()).toEqual([ACME]);
    expect(sent()).toEqual([]);
  });

  test("lose a rule that was deleted there, and nothing is sent back", async () => {
    await connect(theirs({ rules: rules("a", 2) }));
    await pretend.helper.say(share(theirs({ rules: rules("a", 1), changedAt: NOON + 20 })));
    expect((await shared()).rules).toEqual(rules("a", 1));
    expect(sent()).toEqual([]);
  });

  test("join this profile's own at first, and are sent back once", async () => {
    const mine = { ...newShared(), changedAt: 100, rules: rules("h", 4) };
    await saveSettings({ version: 1, installedAt: 0, shared: mine });
    await connect(theirs({ rules: rules("a", 10) }));

    const joined = await shared();
    expect(joined.rules).toEqual([...rules("a", 10), ...rules("h", 4)]);
    expect(joined.members).toEqual([OTHER, (await settings()).profileId]);
    expect(sent()).toEqual([joined]);

    await pretend.helper.say(share(joined));
    await start();
    await welcome();
    expect(await shared()).toEqual(joined);
    expect(sent()).toEqual([joined]);
  });

  test("that are older change nothing", async () => {
    await connect();
    await edit(pinAcme);
    const before = await shared();
    await pretend.helper.say(share(theirs({ rules: rules("a", 1), changedAt: NOON - 1 })));
    expect(await shared()).toEqual(before);
  });

  test("with the wrong shape change nothing", async () => {
    await connect();
    await edit(pinAcme);
    const before = await localArea().get();
    await pretend.helper.say({
      type: "share",
      shared: { changedAt: NOON + 50, value: { rules: "all" } },
    });
    expect(await localArea().get()).toEqual(before);
    expect(sent()).toHaveLength(1);
  });

  test("that can't be saved leave the old ones, aren't sent, and come at the next start", async () => {
    await connect();
    const value = theirs({ rules: [rule("acme")] });
    pretend.fail("storage.set");
    await pretend.helper.say(share(value));
    expect(await shared()).toEqual(newShared());
    expect(logged).toHaveBeenCalledTimes(1);
    logged.mockClear();

    await connect(value);
    expect(await shared()).toEqual(value);
  });
});

describe("what pages are told", () => {
  const gone = (helper: string) => ({ helper, others: [] });

  test("is who else is there, as that changes", async () => {
    await start();
    expect(await loadProfiles()).toEqual(gone("connecting"));
    await welcome();
    expect(await loadProfiles()).toEqual({ helper: "here", others: [home] });
    const away = { ...home, here: false };
    await pretend.helper.say({ type: "others", others: [away] });
    expect(await loadProfiles()).toEqual({ helper: "here", others: [away] });
  });

  test.each(["not-installed", "not-allowed"] as const)(
    "is that the helper is %s, which no timer tries again",
    async (state) => {
      pretend.helper.is(state);
      await start();
      expect(await loadProfiles()).toEqual(gone(state));
      pretend.helper.is("here");
      await pretend.tick(10 * MINUTE);
      expect(hellos()).toEqual([]);
    },
  );

  test("is that the helper stopped, when it says nothing for five seconds", async () => {
    await start();
    await pretend.tick(5 * SECOND - 1);
    expect(await loadProfiles()).toEqual(gone("connecting"));
    await pretend.tick(1);
    expect(await loadProfiles()).toEqual(gone("stopped"));
    await edit(pinAcme);
    expect(pinned()).toEqual([ACME]);
  });

  test.each([
    ["older", 0, "old-helper"],
    ["newer", 2, "old-layby"],
  ])("is which one is old when the helper is %s", async (_, protocol, state) => {
    await start();
    await pretend.helper.say({ type: "wrong-version", protocol });
    await pretend.tick(10 * MINUTE);
    expect(await loadProfiles()).toEqual(gone(state));
    expect(hellos()).toHaveLength(1);
  });
});

describe("this profile's name", () => {
  test("comes from the helper's welcome", async () => {
    await start();
    await pretend.helper.say({
      type: "welcome",
      protocol: 1,
      others: [],
      shared: null,
      expect: [],
      name: "Acme",
    });
    expect(await loadProfiles()).toEqual({ helper: "here", others: [], name: "Acme" });
  });
});

describe("connecting again", () => {
  test("happens a minute after a line that worked drops", async () => {
    await connect();
    await pretend.helper.end();
    expect(await loadProfiles()).toEqual({ helper: "stopped", others: [] });
    await pretend.tick(MINUTE - 1);
    expect(hellos()).toHaveLength(1);
    await pretend.tick(1);
    expect(hellos()).toHaveLength(2);
    await welcome();
    expect(await loadProfiles()).toEqual({ helper: "here", others: [home] });
  });

  test("starts a helper that can't search afresh when a page asks, so an update is seen", async () => {
    await start();
    await welcome();
    await ask({ do: "connect" });
    await pretend.settle();
    expect(hellos()).toHaveLength(2);
  });

  test("does nothing when a page asks while connecting or connected", async () => {
    await start();
    await ask({ do: "connect" });
    await pretend.helper.say({
      type: "welcome",
      protocol: 1,
      others: [home],
      shared: null,
      expect: [],
      version: "2.0.0",
      can: ["search"],
    });
    await ask({ do: "connect" });
    await pretend.settle();
    expect(hellos()).toHaveLength(1);
  });

  test("happens at once when a page asks after the helper stopped answering", async () => {
    await start();
    await pretend.tick(5 * SECOND);
    await ask({ do: "connect" });
    await pretend.settle();
    expect(hellos()).toHaveLength(2);
    expect(await loadProfiles()).toEqual({ helper: "connecting", others: [] });
  });
});

// React's part is played here, so that the hook runs without a page.
let mounted: { subscribe: (listener: () => void) => () => void; view: () => unknown };
vi.mock("react", () => ({
  useSyncExternalStore(subscribe: typeof mounted.subscribe, view: () => unknown) {
    mounted = { subscribe, view };
    return view();
  },
}));

test("a page sees the profiles as they are saved", async () => {
  vi.resetModules();
  const page = await import("./useProfiles");
  const first: ReturnType<typeof useProfiles> = page.useProfiles();
  expect(first).toEqual({ helper: "connecting", others: [] });
  await saveProfiles({ helper: "stopped", others: [] });
  const leave = mounted.subscribe(() => {});
  await pretend.settle();
  expect(mounted.view()).toEqual({ helper: "stopped", others: [] });

  await saveProfiles({ helper: "here", others: [home] });
  await pretend.settle();
  expect(mounted.view()).toEqual({ helper: "here", others: [home] });
  expect(mounted.view()).toBe(mounted.view());
  leave();
});
