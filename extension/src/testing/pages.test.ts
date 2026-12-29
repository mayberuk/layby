import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { askPageAccess, hasPageAccess, onPageAccess } from "../chrome/access";
import { onCard, showCard } from "../chrome/card";
import { onInstalled, openWelcome } from "../chrome/pages";
import { markTab, markToolbar, markWaiting } from "../chrome/toolbar";
import { frameHasText, typedText } from "../chrome/typed";
import type { Card } from "../tabs/messages";
import { pretendChrome, type PretendChrome } from "./pretend-chrome";

let pretend: PretendChrome;
let tabId: number;
const card: Card = {
  key: "orders",
  kind: "wrong",
  here: "Acme",
  others: [{ id: "home", name: "Home" }],
  to: "home",
  stays: true,
};

beforeEach(() => {
  pretend = pretendChrome({
    windows: [[{ url: "http://acme.example/" }, { url: "https://acme.example/orders" }]],
  });
  tabId = pretend.tabs()[1]!.tabId;
});
afterEach(() => {
  vi.restoreAllMocks();
  pretend.remove();
});

test("website access is requested during the click and a refusal grants nothing", async () => {
  const changed = vi.fn();
  const stop = onPageAccess(changed);
  const request = vi.spyOn(chrome.permissions, "request");
  pretend.refusePageAccess(true);
  const refused = askPageAccess();
  expect(request.mock.calls).toEqual([[{ origins: ["http://*/*", "https://*/*"] }]]);
  expect(await refused).toBe(false);
  expect(await hasPageAccess()).toBe(false);
  expect(changed).toHaveBeenCalledTimes(0);
  pretend.refusePageAccess(false);
  expect(await askPageAccess()).toBe(true);
  expect(await hasPageAccess()).toBe(true);
  expect(changed).toHaveBeenCalledTimes(1);
  pretend.pageAccess(false);
  expect(await hasPageAccess()).toBe(false);
  expect(changed).toHaveBeenCalledTimes(2);
  stop();
  pretend.pageAccess(true);
  pretend.pageAccess(false);
  await pretend.settle();
  expect(changed).toHaveBeenCalledTimes(2);
});

test("a rejected permission request leaves website access off", async () => {
  pretend.fail("permissions.request", "No user gesture");
  await expect(askPageAccess()).rejects.toThrow("No user gesture");
  expect(await hasPageAccess()).toBe(false);
});

test("without access, including after revocation, no script runs", async () => {
  const execute = vi.spyOn(chrome.scripting, "executeScript");
  expect(await typedText(tabId)).toBe("unknown");
  expect(execute).toHaveBeenCalledTimes(0);
  pretend.pageAccess(true);
  expect(await typedText(tabId)).toBe("none");
  pretend.pageAccess(false);
  expect(await typedText(tabId)).toBe("unknown");
  expect(execute.mock.calls).toEqual([
    [{ target: { tabId, allFrames: true }, func: frameHasText }],
  ]);
});

test.each([
  { frames: [false, false], expected: "none" },
  { frames: [false, true], expected: "text" },
  { frames: [true, false], expected: "text" },
  { frames: [false, null], expected: "unknown" },
  { frames: [true, null], expected: "unknown" },
  { frames: [null], expected: "unknown" },
  { frames: [], expected: "unknown" },
  { frames: [undefined], expected: "unknown" },
])("frames $frames give $expected", async ({ frames, expected }) => {
  pretend.pageAccess(true);
  pretend.frames(tabId, frames);
  expect(await typedText(tabId)).toBe(expected);
  expect(await typedText(pretend.tabs()[0]!.tabId)).toBe("none");
});

test.each([
  "permissions.contains",
  "tabs.get",
  "webNavigation.getAllFrames",
  "scripting.executeScript",
] as const)("the result is unknown when Chrome refuses %s", async (call) => {
  pretend.pageAccess(true);
  pretend.fail(call);
  expect(await typedText(tabId)).toBe("unknown");
});

test("a discarded tab and a non-web address are never injected", async () => {
  pretend.pageAccess(true);
  const discarded = await chrome.tabs.discard(tabId);
  const other = await pretend.person.open("chrome://version/");
  const execute = vi.spyOn(chrome.scripting, "executeScript");
  expect(await typedText(discarded!.id!)).toBe("unknown");
  expect(await typedText(other)).toBe("unknown");
  expect(execute).toHaveBeenCalledTimes(0);
});

test("a hung page check becomes unknown at exactly three seconds", async () => {
  pretend.pageAccess(true);
  const execute = vi
    .spyOn(chrome.scripting, "executeScript")
    .mockImplementation(() => new Promise(() => {}));
  const heard: string[] = [];
  void typedText(tabId).then((answer) => heard.push(answer));
  await pretend.tick(2999);
  expect(execute.mock.calls).toEqual([
    [{ target: { tabId, allFrames: true }, func: frameHasText }],
  ]);
  expect(heard).toEqual([]);
  await pretend.tick(1);
  expect(heard).toEqual(["unknown"]);
});

test("only an injected tab receives the complete card", async () => {
  pretend.pageAccess(true);
  expect(await showCard(tabId, "first", card)).toBe(true);
  expect(pretend.cards()).toEqual([{ tabId, card }]);
});

test("a late dismissal cannot take a newer card away", async () => {
  const heard: Card[] = [];
  const dismiss = vi.fn();
  onCard((value) => heard.push(value), dismiss);
  await chrome.runtime.sendMessage({ id: "first", card });
  await chrome.runtime.sendMessage({ id: "second", card });
  expect(heard).toEqual([card, card]);
  await chrome.runtime.sendMessage({ id: "first", card: null });
  expect(dismiss).not.toHaveBeenCalled();
  await chrome.runtime.sendMessage({ id: "second", card: null });
  expect(dismiss).toHaveBeenCalledTimes(1);
});

test.each(["scripting.executeScript", "tabs.sendMessage"] as const)(
  "no card when Chrome refuses %s",
  async (call) => {
    pretend.pageAccess(true);
    pretend.fail(call);
    expect(await showCard(tabId, "first", card)).toBe(false);
    expect(pretend.cards()).toEqual([]);
  },
);

test("a Chrome page refuses the card even with website access", async () => {
  pretend.pageAccess(true);
  const settings = await pretend.person.open("chrome://version/");
  expect(await showCard(settings, "first", card)).toBe(false);
  expect(pretend.cards()).toEqual([]);
});

test("a closed tab cannot receive a card", async () => {
  pretend.pageAccess(true);
  await pretend.person.close(tabId);
  expect(await showCard(tabId, "first", card)).toBe(false);
  expect(pretend.cards()).toEqual([]);
});

test("a page without access cannot receive a card", async () => {
  expect(await showCard(tabId, "first", card)).toBe(false);
  expect(pretend.cards()).toEqual([]);
});

test("only a new install opens Welcome through the install listener", async () => {
  await pretend.start(() => onInstalled(() => void openWelcome()));
  expect(pretend.tabs().map((tab) => tab.url)).toEqual([
    "http://acme.example/",
    "https://acme.example/orders",
    chrome.runtime.getURL("welcome.html"),
  ]);
  await pretend.update();
  await pretend.start(() => onInstalled(() => void openWelcome()));
  expect(
    pretend
      .tabs()
      .filter((tab) => tab.active)
      .map((tab) => tab.url),
  ).toEqual([chrome.runtime.getURL("welcome.html")]);
  expect(pretend.tabs()).toHaveLength(3);
});

test("clearing a tab mark restores the count, and clearing the count restores the snooze dot", async () => {
  const global = () => chrome.action.getBadgeText({});
  await markWaiting(12);
  await markToolbar(true);
  expect(await global()).toBe("12");
  await markTab(tabId, true);
  expect(await chrome.action.getBadgeText({ tabId })).toBe("•");
  expect(await global()).toBe("12");
  await markTab(tabId, false);
  expect(await chrome.action.getBadgeText({ tabId })).toBe("12");
  await markWaiting(0);
  expect(await global()).toBe("•");
  await markWaiting(1);
  await markToolbar(false);
  expect(await global()).toBe("1");
  await markWaiting(0);
  expect(await global()).toBe("");
});

test("marking a vanished tab leaves the shared badge alone", async () => {
  await markWaiting(3);
  await pretend.person.close(tabId);
  await markTab(tabId, true);
  expect(await chrome.action.getBadgeText({})).toBe("3");
});

test("a badge failure on an open tab reaches the caller", async () => {
  pretend.fail("action.setBadgeBackgroundColor", "Badge refused");
  await expect(markTab(tabId, true)).rejects.toThrow("Badge refused");
});
