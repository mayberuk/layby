import type { FromHelper, ToHelper } from "@layby/shared/protocol";
import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
import { ask } from "../chrome/messages";
import { loadProfiles } from "../chrome/session";
import { loadSettings, saveSettings } from "../chrome/settings";
import { openStore } from "../chrome/store";
import { startBackground } from "../tabs/start";
import { localArea } from "../testing/local-area";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { elsewhereFeature } from "./elsewhere";

const NOON = Date.UTC(2026, 11, 29, 12);
const OTHER = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";
const home = { id: OTHER, name: "Home", here: true };

let pretend: PretendChrome;

beforeEach(() => {
  pretend = pretendChrome({
    now: NOON,
    windows: [
      [{ url: "https://acme.example/backoff", title: "Retry backoff" }],
      [{ url: "https://birch.example/menu", title: "Bakery menu" }],
    ],
  });
  pretend.helper.is("here");
});
afterEach(() => pretend.remove());

async function connect(can: string[] | null = ["search"]): Promise<void> {
  await pretend.start(() => startBackground([elsewhereFeature]));
  await pretend.helper.say({
    type: "welcome",
    protocol: 1,
    others: [home],
    shared: null,
    expect: [],
    ...(can && { version: "2.0.0", can }),
  });
}

async function hear(message: FromHelper): Promise<void> {
  await pretend.helper.say(message);
}
const received = <T extends ToHelper["type"]>(type: T) =>
  pretend.helper
    .received()
    .filter((message): message is Extract<ToHelper, { type: T }> => message.type === type);

/** Asks as the popup does, and returns once the helper has the request. */
async function asking<T extends Parameters<typeof ask>[0]>(message: T) {
  const answer = ask(message);
  await pretend.settle();
  return { answer };
}

const found = {
  id: OTHER,
  name: "Home",
  tabs: [{ tab: 7, title: "Backoff, a card game", url: "https://games.example/backoff" }],
};

describe("asking the other profiles", () => {
  test("sends what was typed, and gives the popup each profile's tabs", async () => {
    await connect();
    const { answer } = await asking({ do: "search", query: "  backoff " });
    const [sent] = received("search");
    expect(sent?.query).toBe("backoff");
    await hear({ type: "results", requestId: sent!.requestId, profiles: [found] });
    expect(await answer).toEqual({ ok: true, undo: null, found: [found] });
  });

  test("saves nothing of what another profile answers", async () => {
    await connect();
    const { answer } = await asking({ do: "search", query: "backoff" });
    const [sent] = received("search");
    await hear({ type: "results", requestId: sent!.requestId, profiles: [found] });
    await answer;
    const kept = JSON.stringify([
      await localArea().get(null),
      await chrome.storage.session.get(null),
      await (await openStore()).open(),
    ]);
    expect(kept).not.toContain("games.example");
  });

  test("an earlier search's late results don't answer a later one", async () => {
    await connect();
    const first = await asking({ do: "search", query: "back" });
    const second = await asking({ do: "search", query: "backoff" });
    const [a, b] = received("search");
    await hear({ type: "results", requestId: a!.requestId, profiles: [found] });
    await hear({ type: "results", requestId: b!.requestId, profiles: [] });
    expect(await first.answer).toMatchObject({ found: [] });
    expect(await second.answer).toMatchObject({ found: [] });
  });

  test("gives up on a helper that never answers", async () => {
    await connect();
    const { answer } = await asking({ do: "search", query: "backoff" });
    await pretend.tick(3_000);
    expect(await answer).toEqual({ ok: true, undo: null, found: [] });
  });

  test("a helper that can't search is never asked", async () => {
    await connect(null);
    const { answer } = await asking({ do: "search", query: "backoff" });
    expect(await answer).toEqual({ ok: true, undo: null, found: [] });
    expect(received("search")).toEqual([]);
  });

  test.each([
    ["done", { ok: true, undo: null }],
    ["refused", { ok: false, problem: "gone" }],
    ["no-answer", { ok: false, problem: "no-answer" }],
  ] as const)("picking a result asks its profile to show it: %s", async (result, expected) => {
    await connect();
    const { answer } = await asking({ do: "show", to: OTHER, tab: 7 });
    const [sent] = received("show");
    expect(sent).toMatchObject({ to: OTHER, tab: 7 });
    await hear({ type: "answer", requestId: sent!.requestId, result });
    expect(await answer).toEqual(expected);
  });
});

describe("answering another profile", () => {
  const requestId = crypto.randomUUID();
  async function search(query: string) {
    await hear({ type: "find", requestId, from: OTHER, query });
    return received("found").at(-1)?.tabs;
  }
  const tabId = (url: string) => pretend.tabs().find((tab) => tab.url === url)!.tabId;

  test("finds open tabs as the popup does, and sends nothing about the rest", async () => {
    await connect();
    expect(await search("backoff acme")).toEqual([
      {
        tab: tabId("https://acme.example/backoff"),
        title: "Retry backoff",
        url: "https://acme.example/backoff",
      },
    ]);
  });

  test("finds by group name too", async () => {
    await connect();
    await pretend.person.group([tabId("https://birch.example/menu")], "Errands");
    expect(await search("errands")).toMatchObject([{ title: "Bakery menu" }]);
  });

  test("leaves out a tab that has been closed", async () => {
    await connect();
    await pretend.person.close(tabId("https://acme.example/backoff"));
    expect(await search("backoff")).toEqual([]);
  });

  test("sends at most 20 tabs, the latest used first", async () => {
    await connect();
    for (let i = 1; i <= 25; i++) {
      await pretend.tick(1_000);
      await pretend.person.open(`https://docs.acme.example/${i}`, { active: true });
    }
    const tabs = await search("docs.acme.example");
    expect(tabs?.map((tab) => new URL(tab.url).pathname)).toEqual(
      Array.from({ length: 20 }, (_, i) => `/${25 - i}`),
    );
  });

  test("brings a found tab and its window to the front", async () => {
    await connect();
    const id = tabId("https://birch.example/menu");
    const behind = (await chrome.tabs.get(id)).windowId;
    expect((await chrome.windows.getLastFocused()).id).not.toBe(behind);
    await hear({ type: "show", requestId, from: OTHER, tab: id });
    expect((await chrome.windows.getLastFocused()).id).toBe(behind);
    expect((await chrome.tabs.get(id)).active).toBe(true);
    expect(received("answer")).toEqual([{ type: "answer", requestId, result: "done" }]);
  });

  test("refuses to show a tab that has gone", async () => {
    await connect();
    await hear({ type: "show", requestId, from: OTHER, tab: 9999 });
    expect(received("answer")).toEqual([{ type: "answer", requestId, result: "refused" }]);
  });

  test("a profile that isn't findable sends no tabs and shows none", async () => {
    await connect();
    await saveSettings({ ...(await loadSettings(NOON)), findable: false });
    expect(await search("backoff")).toEqual([]);
    const id = tabId("https://birch.example/menu");
    await hear({ type: "show", requestId, from: OTHER, tab: id });
    expect(received("answer")).toEqual([{ type: "answer", requestId, result: "refused" }]);
  });
});

test("keeps the helper's version and what it can do, while it's there", async () => {
  await connect();
  await hear({ type: "others", others: [] });
  expect(await loadProfiles()).toEqual({
    helper: "here",
    others: [],
    version: "2.0.0",
    can: ["search"],
  });
  await pretend.helper.end();
  expect(await loadProfiles()).toEqual({ helper: "stopped", others: [] });
});

test("connects again within seconds when the helper is being replaced", async () => {
  await connect();
  await hear({ type: "replaced" });
  await pretend.tick(5_000);
  expect(received("hello")).toHaveLength(2);
});
