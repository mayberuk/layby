import type { Rule, RuleGroup, Shared } from "@layby/shared";
import { afterEach, beforeEach, expect, type MockInstance, test, vi } from "vite-plus/test";
import { ask } from "../../chrome/messages";
import { loadSettings, saveSettings } from "../../chrome/settings";
import { startBackground } from "../../tabs/start";
import { type PretendChrome, pretendChrome } from "../../testing/pretend-chrome";
import { welcomeFeature } from "./feature";

const NOON = Date.UTC(2026, 11, 29, 12);
const ACME = "https://acme.example/";

let pretend: PretendChrome;
let logged: MockInstance<typeof console.error>;

beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  pretend = pretendChrome({ now: NOON, windows: [[{ url: ACME }]] });
});
afterEach(() => {
  pretend.remove();
  const unexpected = [...logged.mock.calls];
  vi.restoreAllMocks();
  expect(unexpected).toEqual([]);
});

const start = () => pretend.start(() => startBackground([welcomeFeature]));
const welcomePages = () => pretend.tabs().filter(({ url }) => url.endsWith("/welcome.html"));

async function send<T>(sent: Promise<T>): Promise<T> {
  await pretend.settle();
  return sent;
}

const shared = async (): Promise<Shared> => (await loadSettings(NOON)).shared;

const group: RuleGroup = { id: "g", name: "Acme", color: "orange" };
const rule = (id: string, value: string, then: Rule["then"]): Rule => ({
  id,
  when: "tab",
  any: false,
  conditions: [{ look: "site", value }],
  then,
});
const acme = rule("acme", "acme.example", { group: "g", close: 1000 });
const local = rule("local", "localhost", { close: 2000 });
const picked = [{ rule: acme, group }, { rule: local }];

test("installing opens one welcome page, and a restart or an update opens none", async () => {
  await start();
  expect(welcomePages()).toHaveLength(1);

  await pretend.person.close(welcomePages()[0]!.tabId);
  await start();
  await pretend.update();
  await start();

  expect(welcomePages()).toEqual([]);
});

test("closing the page unpressed leaves the rules and tabs as they were", async () => {
  await start();
  const before = await shared();

  await pretend.person.close(welcomePages()[0]!.tabId);

  expect(await shared()).toEqual(before);
  expect(before.rules).toEqual([]);
  expect(pretend.tabs().map(({ url, group, pinned }) => ({ url, group, pinned }))).toEqual([
    { url: ACME, group: null, pinned: false },
  ]);
});

test("begin adds the ticked rules in their order, and one undo takes all of them back", async () => {
  await start();

  const answer = await send(ask({ do: "begin", rules: picked }));

  expect(answer).toEqual({ ok: true, undo: expect.any(String) });
  expect((await shared()).rules).toEqual([acme, local]);
  expect((await shared()).groups).toEqual([group]);

  await send(ask({ do: "undo", id: (answer as { undo: string }).undo }));

  expect((await shared()).rules).toEqual([]);
  expect((await shared()).groups).toEqual([]);
});

test("a rule that is there already isn't added again, nor is its group", async () => {
  await start();
  const theirs = rule("theirs", "Acme.example", { close: null });
  // A link rule for a site says nothing about its tab rules.
  const link: Rule = { ...rule("link", "localhost", { profile: "home" }), when: "link" };
  const settings = await loadSettings(NOON);
  await saveSettings({ ...settings, shared: { ...settings.shared, rules: [theirs, link] } });

  await send(ask({ do: "begin", rules: picked }));

  expect((await shared()).rules).toEqual([local, theirs, link]);
  expect((await shared()).groups).toEqual([]);
});

test("with nothing ticked, begin changes nothing and offers no undo", async () => {
  await start();
  const before = await shared();

  const answer = await send(ask({ do: "begin", rules: [] }));

  expect(answer).toEqual({ ok: true, undo: null });
  expect(await shared()).toEqual(before);
});

test("a failed save says so and adds nothing", async () => {
  await start();
  pretend.fail("storage.set");

  const answer = await send(ask({ do: "begin", rules: picked }));

  expect(answer).toEqual({ ok: false, problem: "not-saved" });
  expect((await shared()).rules).toEqual([]);
  logged.mockClear();
});
