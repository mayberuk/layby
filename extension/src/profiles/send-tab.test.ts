import { newShared, readRules } from "@layby/shared";
import type { Reason, Result } from "@layby/shared/protocol";
import { describe, expect, onTestFinished, test, vi } from "vite-plus/test";
import * as chromeTabs from "../chrome/tabs";
import { closingOf } from "../features/closing/may-close";
import { createKeeper } from "../tabs/keeper";
import { reopen } from "../tabs/undo";
import { pretendChrome } from "../testing/pretend-chrome";
import { createProfiles } from "./profiles";
import { sendTab } from "./send-tab";

const NOON = Date.UTC(2026, 11, 29, 12);
const ACME = "https://acme.example/report?team=1#top";
const BIRCH = "https://birch.example/";
const HOME = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";

async function begin(url = ACME, installed = true) {
  const pretend = pretendChrome({ now: NOON, windows: [[{ url: BIRCH }, { url }]] });
  onTestFinished(() => pretend.remove());
  if (installed) pretend.helper.is("here");
  const keeper = await createKeeper();
  const { saved } = await keeper.inTurn(() => keeper.sync());
  const tab = saved.find((record) => record.url === url)!;
  keeper.profiles = createProfiles(keeper, () => {});
  keeper.profiles.connect();
  await pretend.settle();
  const welcome = () =>
    pretend.helper.say({
      type: "welcome",
      protocol: 1,
      others: [{ id: HOME, name: "Home", here: false }],
      shared: null,
      expect: [],
    });
  if (installed) await welcome();

  const send = (reason?: Reason) => sendTab(keeper, tab.key, HOME, undefined, reason);
  const opens = () => pretend.helper.received().filter((message) => message.type === "open");
  const urls = () => pretend.tabs().map((live) => live.url);
  const record = async () => (await keeper.store.open()).find((each) => each.key === tab.key);
  async function waiting(reason?: Reason) {
    const sent = send(reason);
    await pretend.settle();
    const requestId = opens()[0]!.requestId;
    expect(opens()).toEqual([{ type: "open", requestId, to: HOME, url, reason: reason ?? "rule" }]);
    const answer = (result: Result) => pretend.helper.say({ type: "answer", requestId, result });
    return { sent, answer };
  }
  return { pretend, keeper, tab, send, opens, urls, record, waiting, welcome };
}

/** From now on Chrome shows this tab as still at its page while it loads another. */
function startLoading(tabId: number, pendingUrl: string): void {
  const { liveTabs } = chromeTabs;
  const spy = vi
    .spyOn(chromeTabs, "liveTabs")
    .mockImplementation(async () =>
      (await liveTabs()).map((tab) => (tab.tabId === tabId ? { ...tab, pendingUrl } : tab)),
    );
  onTestFinished(() => spy.mockRestore());
}

test("a move waits for done, names the destination and can be reopened here", async () => {
  const { pretend, keeper, tab, waiting, record, urls } = await begin("http://acme.example/");
  const { sent, answer } = await waiting();
  await pretend.tick(59_999);
  expect(urls()).toEqual([BIRCH, "http://acme.example/"]);
  expect(await record()).toEqual({ ...tab, sending: { to: HOME, at: NOON } });
  expect(await keeper.store.closed()).toEqual([]);
  await answer("done");
  expect(await sent).toBe("moved");
  expect(urls()).toEqual([BIRCH]);
  const closed = await keeper.store.closed();
  expect(closed).toMatchObject([
    {
      key: tab.key,
      url: "http://acme.example/",
      why: { kind: "moved", to: HOME, name: "Home" },
      closedAt: NOON + 59_999,
    },
  ]);
  const reopened = await keeper.inTurn(() => reopen(keeper, closed[0]!, {}));
  expect(reopened).toEqual({ ok: true, undo: null });
  expect(urls()).toEqual([BIRCH, "http://acme.example/"]);
  expect(await keeper.store.closed()).toEqual([]);
  expect((await record())?.sending).toBeUndefined();
});

test.each(["rule", "card", "move"] as const)(
  "the other profile is told why: %s",
  async (reason) => {
    const { waiting, urls } = await begin();
    const { sent, answer } = await waiting(reason);
    await answer("done");
    expect(await sent).toBe("moved");
    expect(urls()).toEqual([BIRCH]);
  },
);

describe("the profile's only tab", () => {
  test("isn't sent by a move, before or after the others close", async () => {
    const { pretend, keeper, tab, send, waiting, urls, opens, record } = await begin();
    const { sent, answer } = await waiting("move");
    await pretend.person.close(pretend.tabs()[0]!.tabId);
    await answer("done");
    expect(await sent).toBe("last-tab");
    expect(await send("move")).toBe("last-tab");
    expect(opens()).toHaveLength(1);
    expect(urls()).toEqual([ACME]);
    expect(await record()).toMatchObject({ key: tab.key, state: "open", leaving: null });
    expect((await record())?.sending).toBeUndefined();
    expect((await keeper.store.closed()).map(({ url }) => url)).toEqual([BIRCH]);
  });

  test.each(["rule", "card"] as const)("is sent by a %s", async (reason) => {
    const { pretend, waiting, urls } = await begin();
    await pretend.person.close(pretend.tabs()[0]!.tabId);
    const { sent, answer } = await waiting(reason);
    await answer("done");
    expect(await sent).toBe("moved");
    expect(urls()).toEqual([]);
  });
});

test.each(["refused", "no-such-profile", "cannot-start", "no-answer", "disconnect"] as const)(
  "%s keeps the original tab and clears sending",
  async (result) => {
    const { pretend, keeper, waiting, urls, tab, record } = await begin();
    const { sent, answer } = await waiting();
    if (result === "disconnect") await pretend.helper.end();
    else await answer(result);
    expect(await sent).toBe(result === "disconnect" ? "no-answer" : result);
    expect(urls()).toEqual([BIRCH, ACME]);
    expect(await record()).toEqual(tab);
    expect(await keeper.store.closed()).toEqual([]);
  },
);

test("without a helper the tab stays and is no longer sending", async () => {
  const { tab, record, send, opens, urls } = await begin(ACME, false);
  expect(await send()).toBe("no-helper");
  expect(opens()).toEqual([]);
  expect(urls()).toEqual([BIRCH, ACME]);
  expect(await record()).toEqual(tab);
});

test("a file address never goes to the helper", async () => {
  const { tab, record, send, opens } = await begin("file:///acme.txt");
  expect(await send()).toBe("changed");
  expect(opens()).toEqual([]);
  expect(await record()).toEqual(tab);
});

test("another turn can run but cannot send or automatically close the same tab", async () => {
  const { send, opens, waiting, record } = await begin();
  const { sent, answer } = await waiting();
  expect(await send()).toBe("changed");
  expect(opens()).toHaveLength(1);
  const tab = (await record())!;
  expect(tab.sending).toEqual({ to: HOME, at: NOON });
  const shared = newShared();
  const given = {
    settings: { version: 1 as const, installedAt: 0, shared },
    rules: readRules(shared),
    watch: { awakeSince: 0, editedAt: 0, dueAt: null },
  };
  expect(closingOf(tab, given, NOON)).toBeNull();
  await answer("done");
  expect(await sent).toBe("moved");
});

test("a failed save before sending makes no request", async () => {
  const { pretend, send, opens, urls, record, tab } = await begin();
  pretend.fail("save", "Disk full");
  await expect(send()).rejects.toThrow("Disk full");
  expect(opens()).toEqual([]);
  expect(urls()).toEqual([BIRCH, ACME]);
  expect(await record()).toEqual(tab);
});

test("a failed save after done leaves the tab open", async () => {
  const { pretend, waiting, urls, record, tab } = await begin();
  const { sent, answer } = await waiting();
  pretend.fail("save", "Disk full");
  const failed = expect(sent).rejects.toThrow("Disk full");
  await answer("done");
  await failed;
  expect(urls()).toEqual([BIRCH, ACME]);
  expect(await record()).toEqual(tab);
});

test("a sending mark that couldn't be cleared goes at the next comparison", async () => {
  const { pretend, keeper, waiting, record, tab, send, opens } = await begin();
  const { sent, answer } = await waiting();
  pretend.fail("save", "Disk full");
  const failed = expect(sent).rejects.toThrow("Disk full");
  await answer("refused");
  await failed;
  expect((await record())?.sending).toEqual({ to: HOME, at: NOON });

  await keeper.inTurn(() => keeper.sync());
  expect(await record()).toEqual(tab);
  void send();
  await pretend.settle();
  expect(opens()).toHaveLength(2);
});

test("a second answer to one send cannot settle another that is waiting", async () => {
  const { pretend, keeper, waiting, opens, urls } = await begin();
  const { sent, answer } = await waiting();
  await answer("refused");
  expect(await sent).toBe("refused");

  const other = (await keeper.store.open()).find((each) => each.url === BIRCH)!;
  const next = sendTab(keeper, other.key, HOME);
  await pretend.settle();
  await answer("done");
  expect(urls()).toEqual([BIRCH, ACME]);

  const { requestId } = opens()[1]!;
  await pretend.helper.say({ type: "answer", requestId, result: "refused" });
  expect(await next).toBe("refused");
  expect(urls()).toEqual([BIRCH, ACME]);
  expect(await keeper.store.closed()).toEqual([]);
});

test("a new background forgets the pending send and ignores a late done", async () => {
  const { pretend, waiting, welcome, urls, tab, opens } = await begin();
  const { answer } = await waiting();
  pretend.stop();
  await pretend.start(() => {});
  const keeper = await createKeeper();
  keeper.profiles = createProfiles(keeper, () => {});
  keeper.profiles.connect();
  await pretend.settle();
  const { saved } = await keeper.inTurn(() => keeper.sync());
  expect(saved.find((each) => each.key === tab.key)).toEqual(tab);
  await welcome();
  await answer("done");
  expect(urls()).toEqual([BIRCH, ACME]);
  expect(opens()).toHaveLength(1);
  expect(await keeper.store.closed()).toEqual([]);
});

test("a page opened after the decision stays here, and is sent only once it's decided about", async () => {
  const { pretend, keeper, tab, opens, urls, record } = await begin();
  const next = "https://acme.example/opened-by-hand";
  await pretend.person.navigate(tab.tabId, next);
  const sent = sendTab(keeper, tab.key, HOME, { decided: ACME, asked: ACME });
  await pretend.settle();
  expect(opens()).toEqual([]);
  expect(await sent).toBe("changed");
  expect(urls()).toEqual([BIRCH, next]);
  expect((await record())?.sending).toBeUndefined();
  expect(await keeper.store.closed()).toEqual([]);

  void sendTab(keeper, tab.key, HOME, { decided: next, asked: next });
  await pretend.settle();
  expect(opens()).toMatchObject([{ to: HOME, url: next }]);
});

test("a link that led to a sign-in page is sent as the address that was clicked", async () => {
  const signIn = "https://acme.example/sign-in";
  const { pretend, keeper, tab, opens, urls } = await begin(signIn);
  const sent = sendTab(keeper, tab.key, HOME, { decided: signIn, asked: ACME });
  await pretend.settle();
  expect(opens()).toMatchObject([{ to: HOME, url: ACME }]);
  const { requestId } = opens()[0]!;
  await pretend.helper.say({ type: "answer", requestId, result: "done" });
  expect(await sent).toBe("moved");
  expect(urls()).toEqual([BIRCH]);
});

test("a tab that is loading another page isn't sent", async () => {
  const { pretend, keeper, tab, send, opens, urls, record } = await begin();
  startLoading(tab.tabId, "https://acme.example/next");
  const sent = send();
  await pretend.settle();
  expect(opens()).toEqual([]);
  expect(await sent).toBe("changed");
  expect(urls()).toEqual([BIRCH, ACME]);
  expect(await record()).toEqual(tab);
  expect(await keeper.store.closed()).toEqual([]);
});

test("a tab that starts loading another page before done stays open", async () => {
  const { keeper, tab, waiting, urls, record } = await begin();
  const { sent, answer } = await waiting();
  startLoading(tab.tabId, "https://acme.example/next");
  await answer("done");
  expect(await sent).toBe("changed");
  expect(urls()).toEqual([BIRCH, ACME]);
  expect(await record()).toEqual(tab);
  expect(await keeper.store.closed()).toEqual([]);
});

test("a changed fragment before done keeps the new address open", async () => {
  const { pretend, tab, waiting, record, urls, keeper } = await begin();
  const { sent, answer } = await waiting();
  const next = "https://acme.example/report?team=1#end";
  await pretend.person.navigate(tab.tabId, next);
  await answer("done");
  expect(await sent).toBe("changed");
  expect(urls()).toEqual([BIRCH, next]);
  expect(await record()).toMatchObject({ key: tab.key, url: next });
  expect((await record())?.sending).toBeUndefined();
  expect(await keeper.store.closed()).toEqual([]);
});

test("a tab closed by hand before done keeps its own reason and cannot be sent again", async () => {
  const { pretend, keeper, tab, waiting, urls, send, opens } = await begin();
  const { sent, answer } = await waiting();
  await pretend.person.close(tab.tabId);
  await answer("done");
  expect(await sent).toBe("gone");
  expect(await send()).toBe("gone");
  expect(opens()).toHaveLength(1);
  expect(urls()).toEqual([BIRCH]);
  expect(await keeper.store.closed()).toMatchObject([{ key: tab.key, why: { kind: "person" } }]);
});

test("a refused close after done leaves the original tab usable", async () => {
  const { pretend, waiting, urls, record, tab } = await begin();
  const { sent, answer } = await waiting();
  pretend.fail("tabs.remove");
  await answer("done");
  expect(await sent).toBe("changed");
  expect(urls()).toEqual([BIRCH, ACME]);
  expect(await record()).toEqual(tab);
});
