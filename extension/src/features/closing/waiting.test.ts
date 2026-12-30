import { newSettings, newShared, type Shared } from "@layby/shared";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  type MockInstance,
  test,
  vi,
} from "vite-plus/test";
import { onChanged } from "../../chrome/changes";
import { ask } from "../../chrome/messages";
import { saveSettings } from "../../chrome/settings";
import { openStore } from "../../chrome/store";
import * as chromeTabs from "../../chrome/tabs";
import * as timers from "../../chrome/timers";
import * as toolbar from "../../chrome/toolbar";
import * as typed from "../../chrome/typed";
import * as watching from "../../chrome/watch";
import background from "../../entrypoints/background";
import type { OpenTab } from "../../tabs/saved-tab";
import { answerTo } from "../../tabs/useAction";
import { type PretendChrome, type PretendTab, pretendChrome } from "../../testing/pretend-chrome";
import { closingFeature } from "./round";

const NOON = Date.UTC(2026, 11, 29, 12);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LIMIT = 2 * HOUR;
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const DELL = "https://dell.example/";
const DRAGGING = "Tabs cannot be edited right now (user may be dragging a tab).";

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

function expectLogged(times: number): void {
  expect(logged).toHaveBeenCalledTimes(times);
  logged.mockClear();
}

const start = () => pretend.start(() => background.main());

const save = (shared: Partial<Shared> = {}) =>
  saveSettings({
    ...newSettings(NOON - 30 * DAY),
    shared: { ...newShared(), dormantAfter: null, closeAfter: LIMIT, ...shared },
  });

/** Opens these at noon in one window, Acme in front. Each closes after 2 hours unused. */
async function begin(
  tabs: (string | PretendTab)[],
  { access = true, texts = [] }: { access?: boolean; texts?: string[] } = {},
): Promise<void> {
  pretend = pretendChrome({
    now: NOON,
    windows: [
      [{ url: ACME }, ...tabs.map((tab) => (typeof tab === "string" ? { url: tab } : tab))],
    ],
  });
  pretend.pageAccess(access);
  for (const url of texts) pretend.frames(idOf(url), [true]);
  await save();
  await pretend.start(() => {});
  await start();
}

function idOf(url: string): number {
  const found = pretend.tabs().find((tab) => tab.url === url);
  if (!found) throw new Error(`No tab shows ${url}.`);
  return found.tabId;
}

const urls = () => pretend.tabs().map((tab) => tab.url);
const openTabs = async () => (await openStore()).open();

async function recordOf(url: string): Promise<OpenTab> {
  const found = (await openTabs()).find((tab) => tab.url === url);
  if (!found) throw new Error(`No record of ${url}.`);
  return found;
}

/** Every address with where it is, so that a tab in both lists or in neither shows up. */
async function listed(): Promise<string[]> {
  const store = await openStore();
  const [open, closed] = [await store.open(), await store.closed()];
  return [
    ...open.map(({ url, waiting }) => `${url} ${waiting ? `waits: ${waiting.why}` : "open"}`),
    ...closed.map((tab) => `${tab.url} ${tab.why.kind}`),
  ].sort();
}

/** Ids of the tabs whose pages were looked into since this was called. */
function watchAsking(): () => number[] {
  const asking = vi.spyOn(typed, "typedText");
  return () => asking.mock.calls.map(([tabId]) => tabId);
}

/** Does something while Layby looks into the pages. */
function whileAsking(act: () => unknown): void {
  const real = typed.typedText;
  let isDone = false;
  vi.spyOn(typed, "typedText").mockImplementation(async (tabId, options) => {
    const answer = await real(tabId, options);
    if (!isDone) {
      isDone = true;
      await act();
    }
    return answer;
  });
}

describe("an overdue tab", () => {
  test.each<[string, (tabId: number) => unknown, string]>([
    ["no text", (tabId) => pretend.frames(tabId, [false, false]), "unused"],
    ["text in the page", (tabId) => pretend.frames(tabId, [true, false]), "waits: text"],
    ["text in a frame", (tabId) => pretend.frames(tabId, [false, true]), "waits: text"],
    [
      "a frame that can't be read",
      (tabId) => pretend.frames(tabId, [false, null]),
      "waits: unknown",
    ],
    [
      "a page Chrome won't look into",
      () => pretend.fail("scripting.executeScript"),
      "waits: unknown",
    ],
    ["an unloaded page", (tabId) => chromeTabs.unloadTab(tabId), "waits: unknown"],
  ])("with %s", async (_, prepare, expected) => {
    await begin([BIRCH]);
    await prepare(idOf(BIRCH));
    await pretend.tick(LIMIT);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} ${expected}`]);
    expect(urls()).toEqual(expected === "unused" ? [ACME] : [ACME, BIRCH]);
    expect(pretend.badge()).toBe(expected === "unused" ? "" : "1");
  });

  test("isn't looked into before its limit, and then waits from that moment", async () => {
    await begin([BIRCH], { texts: [BIRCH] });
    const asked = watchAsking();
    await pretend.tick(LIMIT - 1);
    expect(asked()).toEqual([]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    await pretend.tick(1);
    expect(asked()).toEqual([idOf(BIRCH)]);
    expect((await recordOf(BIRCH)).waiting).toEqual({ at: NOON + LIMIT, url: BIRCH, why: "text" });
  });

  test("that starts to wait counts as a change by the round, and one that goes on waiting doesn't", async () => {
    const rounds = vi.spyOn(closingFeature, "round");
    await begin([BIRCH], { texts: [BIRCH] });
    rounds.mockClear();
    await pretend.tick(LIMIT);
    await ask({ do: "look" });
    await pretend.settle();
    expect(await Promise.all(rounds.mock.results.map(({ value }) => value))).toEqual([true, false]);
  });

  test("never closes by itself without website access", async () => {
    await begin([BIRCH, CEDAR, DELL], { access: false });
    const calls = [vi.spyOn(chromeTabs, "unloadTab"), vi.spyOn(chromeTabs, "removeTab")];
    await pretend.tick(30 * DAY);
    for (const call of calls) expect(call).not.toHaveBeenCalled();
    expect(urls()).toEqual([ACME, BIRCH, CEDAR, DELL]);
    expect(await listed()).toEqual([
      `${ACME} open`,
      `${BIRCH} waits: unknown`,
      `${CEDAR} waits: unknown`,
      `${DELL} waits: unknown`,
    ]);
    expect(pretend.badge()).toBe("3");
  });

  test("waits after 3 seconds when its page doesn't answer, all of them at the same time", async () => {
    await begin([BIRCH, CEDAR]);
    for (const url of [BIRCH, CEDAR]) pretend.frames(idOf(url), "hung");
    await pretend.tick(LIMIT + 2999);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${CEDAR} open`]);
    await pretend.tick(1);
    expect(await listed()).toEqual([
      `${ACME} open`,
      `${BIRCH} waits: unknown`,
      `${CEDAR} waits: unknown`,
    ]);
  });
});

describe("a tab that waits", () => {
  test("isn't looked into again, even after the code starts again", async () => {
    await begin([BIRCH], { texts: [BIRCH] });
    await pretend.tick(LIMIT);
    const asked = watchAsking();
    pretend.frames(idOf(BIRCH), [false]);
    await pretend.person.open(CEDAR, { active: false });
    await pretend.tick(HOUR);
    pretend.stop();
    await start();
    await pretend.tick(MINUTE);
    expect(asked()).toEqual([]);
    expect((await recordOf(BIRCH)).waiting).toEqual({ at: NOON + LIMIT, url: BIRCH, why: "text" });
  });

  test("is counted on the icon again when the code starts, because Chrome forgets it on quitting", async () => {
    await begin([BIRCH], { texts: [BIRCH] });
    await pretend.tick(LIMIT);
    const marking = vi.spyOn(toolbar, "markWaiting");
    pretend.stop();
    await start();
    expect(marking.mock.calls).toEqual([[1]]);
  });

  test("makes a round with nothing new save nothing and change nothing in Chrome", async () => {
    await begin([BIRCH, CEDAR], { texts: [BIRCH, CEDAR] });
    await pretend.tick(LIMIT);
    const before = await openTabs();
    expect(before.filter((tab) => tab.waiting)).toHaveLength(2);
    const saved = vi.fn();
    const stop = onChanged(saved);
    const calls = [
      vi.spyOn(typed, "typedText"),
      vi.spyOn(timers, "setTimer"),
      vi.spyOn(timers, "clearTimer"),
      vi.spyOn(watching, "saveWatch"),
      vi.spyOn(toolbar, "markWaiting"),
      vi.spyOn(chromeTabs, "unloadTab"),
      vi.spyOn(chromeTabs, "removeTab"),
    ];
    await ask({ do: "look" });
    await pretend.settle();
    stop();
    for (const call of calls) expect(call).not.toHaveBeenCalled();
    expect(saved).not.toHaveBeenCalled();
    expect(await openTabs()).toEqual(before);
  });

  test.each<[string, () => Promise<unknown>]>([
    ["the person looks at it", () => pretend.person.go(idOf(BIRCH))],
    ["it's pinned", () => pretend.person.pin(idOf(BIRCH), true)],
    ["it's kept", async () => ask({ do: "keep", key: (await recordOf(BIRCH)).key, kept: true })],
    ["it plays", () => pretend.person.sound(idOf(BIRCH), true)],
    [
      "its limit becomes longer",
      () => ask({ do: "edit", edit: { type: "limits", dormantAfter: null, closeAfter: DAY } }),
    ],
  ])("stops waiting when %s", async (_, change) => {
    await begin([BIRCH, CEDAR], { texts: [BIRCH] });
    pretend.frames(idOf(CEDAR), [false]);
    await pretend.person.pin(idOf(CEDAR), true);
    await pretend.tick(LIMIT);
    expect(pretend.badge()).toBe("1");
    await change();
    await pretend.settle();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${CEDAR} open`]);
    expect("waiting" in (await recordOf(BIRCH))).toBe(false);
    expect(pretend.badge()).toBe("");
  });

  test("is looked into again a whole limit after the person used it", async () => {
    await begin([BIRCH], { texts: [BIRCH] });
    await pretend.tick(LIMIT);
    await pretend.person.go(idOf(BIRCH));
    pretend.frames(idOf(BIRCH), [false]);
    await pretend.person.go(idOf(ACME));
    await pretend.tick(LIMIT - 1);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    await pretend.tick(1);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
  });

  test("is looked into again at a new address", async () => {
    await begin([BIRCH, DELL], { texts: [BIRCH, DELL] });
    await pretend.tick(LIMIT);
    // The new pages load with nothing typed in them.
    await pretend.person.navigate(idOf(BIRCH), CEDAR);
    expect(await listed()).toEqual([`${ACME} open`, `${CEDAR} unused`, `${DELL} waits: text`]);
    pretend.pageAccess(false);
    await pretend.tick(1000);
    await pretend.person.navigate(idOf(DELL), BIRCH);
    expect((await recordOf(BIRCH)).waiting).toMatchObject({ url: BIRCH, why: "unknown" });
  });

  test.each<[string, () => Promise<unknown>]>([
    [
      "the computer slept",
      async () => {
        pretend.sleep(DAY);
        await pretend.settle();
      },
    ],
    [
      "Chrome started again",
      async () => {
        pretend.quit();
        await pretend.restart({ restore: true });
        await start();
      },
    ],
    [
      "a rule about another site was added",
      () => ask({ do: "edit", edit: { type: "pin-site", id: "dell", site: "dell.example" } }),
    ],
  ])("goes on waiting after %s, and the person can still close it", async (_, happen) => {
    await begin([BIRCH], { texts: [BIRCH] });
    await pretend.tick(LIMIT);
    const asked = watchAsking();
    await happen();
    await pretend.settle();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: text`]);
    expect(asked()).toEqual([]);
    expect(await ask({ do: "close-waiting" })).toMatchObject({ ok: true });
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
  });
});

describe("when website access changes", () => {
  test("each waiting tab is looked into once more: granted, the empty one closes", async () => {
    await begin([BIRCH, CEDAR], { access: false, texts: [BIRCH] });
    await pretend.tick(LIMIT);
    expect(pretend.badge()).toBe("2");
    const asked = watchAsking();
    const both = new Set([idOf(BIRCH), idOf(CEDAR)]);
    pretend.pageAccess(true);
    await pretend.tick(1000);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: text`, `${CEDAR} unused`]);
    expect(pretend.badge()).toBe("1");
    await pretend.tick(HOUR);
    expect(asked()).toHaveLength(2);
    expect(new Set(asked())).toEqual(both);
  });

  test("taken back, a tab with text can no longer be checked", async () => {
    await begin([BIRCH], { texts: [BIRCH] });
    await pretend.tick(LIMIT);
    pretend.pageAccess(false);
    await pretend.tick(1000);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: unknown`]);
  });

  test("a stop before the next look only delays it by half a minute", async () => {
    await begin([BIRCH], { access: false });
    await pretend.tick(LIMIT);
    pretend.pageAccess(true);
    await pretend.settle();
    pretend.stop();
    await start();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: unknown`]);
    await pretend.tick(30_000);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
  });

  test("a failed save doesn't forget it", async () => {
    await begin([BIRCH], { access: false });
    await pretend.tick(LIMIT);
    pretend.frames(idOf(BIRCH), [true]);
    pretend.pageAccess(true);
    pretend.fail("save", "The disk is full.");
    await pretend.tick(1000);
    expectLogged(1);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: unknown`]);
    await pretend.tick(MINUTE);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: text`]);
  });
});

describe("when something goes wrong", () => {
  test("a failed save closes nothing, not even an empty page, and is tried again", async () => {
    await begin([BIRCH, CEDAR], { texts: [BIRCH] });
    pretend.fail("save", "The disk is full.");
    await pretend.tick(LIMIT);
    expectLogged(1);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${CEDAR} open`]);
    expect(urls()).toEqual([ACME, BIRCH, CEDAR]);
    await pretend.tick(MINUTE);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: text`, `${CEDAR} unused`]);
  });

  test("a stop between saving and closing keeps the text, and closes the empty page later", async () => {
    await begin([BIRCH, CEDAR], { texts: [BIRCH] });
    pretend.stopAt("save", "after");
    await pretend.tick(LIMIT);
    expect(urls()).toEqual([ACME, BIRCH, CEDAR]);
    await start();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: text`, `${CEDAR} unused`]);
    expect(pretend.badge()).toBe("1");
  });

  test("a refused badge is logged, and the empty page still closes", async () => {
    await begin([BIRCH, CEDAR], { texts: [BIRCH] });
    pretend.fail("action.setBadgeBackgroundColor", "Badge refused.");
    await pretend.tick(LIMIT);
    expectLogged(1);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: text`, `${CEDAR} unused`]);
    // Closing Cedar was an event, and the round after it tries the badge again.
    expect(pretend.badge()).toBe("1");
  });

  test.each<[string, () => unknown, string[]]>([
    ["it's pinned", () => chromeTabs.setPinned(idOf(BIRCH), true), [`${BIRCH} open`]],
    ["the person goes to it", () => chromeTabs.goToTab(idOf(BIRCH)), [`${BIRCH} open`]],
    ["it begins to play", () => void pretend.person.sound(idOf(BIRCH), true), [`${BIRCH} open`]],
    ["the person closes it", () => void pretend.person.close(idOf(BIRCH)), [`${BIRCH} person`]],
  ])("while pages are looked into, and %s, the answer is out of date", async (_, change, birch) => {
    await begin([BIRCH, CEDAR]);
    whileAsking(change);
    await pretend.tick(LIMIT);
    const others = (await listed()).filter((each) => !each.startsWith(ACME));
    expect(others).toEqual([...birch, `${CEDAR} unused`]);
  });

  test("a brief visit with a new draft invalidates a pending empty answer", async () => {
    await begin([BIRCH]);
    const birch = idOf(BIRCH);
    const acme = idOf(ACME);
    const unloading = vi.spyOn(chromeTabs, "unloadTab");
    const before = (await recordOf(BIRCH)).lastUsed;
    whileAsking(async () => {
      await chromeTabs.goToTab(birch);
      pretend.frames(birch, [true]);
      await chromeTabs.goToTab(acme);

      expect((await recordOf(BIRCH)).lastUsed).toBe(before);
      expect((await chromeTabs.liveTabs()).find(({ tabId }) => tabId === birch)?.active).toBe(
        false,
      );
    });

    await pretend.tick(LIMIT);

    expect(unloading).not.toHaveBeenCalled();
    expect(urls()).toEqual([ACME, BIRCH]);
    expect(await typed.typedText(birch)).toBe("text");
  });

  test("a tab brought forward after the snapshot stays open when a draft is typed", async () => {
    await begin([BIRCH]);
    const birch = idOf(BIRCH);
    const acme = idOf(ACME);
    const liveTabs = chromeTabs.liveTabs;
    const unloading = vi.spyOn(chromeTabs, "unloadTab");
    vi.spyOn(chromeTabs, "liveTabs").mockImplementationOnce(async () => {
      const snapshot = await liveTabs();
      await chromeTabs.goToTab(birch);
      return snapshot;
    });
    whileAsking(async () => {
      pretend.frames(birch, [true]);
      await chromeTabs.goToTab(acme);
    });

    await pretend.tick(LIMIT);

    expect(unloading).not.toHaveBeenCalled();
    expect(urls()).toEqual([ACME, BIRCH]);
  });

  test("a brief visit invalidates only that tab's answer", async () => {
    await begin([BIRCH, CEDAR]);
    const birch = idOf(BIRCH);
    const cedar = idOf(CEDAR);
    whileAsking(async () => {
      await chromeTabs.goToTab(birch);
      pretend.frames(birch, [true]);
      await chromeTabs.goToTab(idOf(ACME));
    });

    await pretend.tick(LIMIT);

    expect(urls()).toEqual([ACME, BIRCH]);
    const checks = vi.mocked(typed.typedText).mock.calls;
    expect(checks.filter(([id]) => id === cedar)).toHaveLength(1);
  });

  test("a page that opened in the tab after the look isn't closed on the old answer", async () => {
    await begin([BIRCH]);
    const unloading = vi.spyOn(chromeTabs, "unloadTab");
    whileAsking(async () => {
      const tabId = idOf(BIRCH);
      void pretend.person.navigate(tabId, CEDAR);
      while (!(await chromeTabs.liveTabs()).some(({ url, loaded }) => url === CEDAR && loaded));
      pretend.frames(tabId, [true]);
    });
    await pretend.tick(LIMIT);
    expect(unloading).not.toHaveBeenCalled();
    expect(await listed()).toEqual([`${ACME} open`, `${CEDAR} waits: text`]);
  });

  test("a page used since it was found empty isn't taken for empty once Chrome unloads it", async () => {
    await begin([BIRCH]);
    const refusing = vi.spyOn(chromeTabs, "removeTab").mockRejectedValue(new Error(DRAGGING));
    await pretend.tick(LIMIT);
    await pretend.person.go(idOf(BIRCH));
    await pretend.person.go(idOf(ACME));
    refusing.mockRestore();
    await chromeTabs.unloadTab(idOf(BIRCH));
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    await pretend.tick(LIMIT);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: unknown`]);
  });
});

describe("Close all", () => {
  test("closes every waiting tab as unused, and no other", async () => {
    await begin([BIRCH, CEDAR], { texts: [BIRCH, CEDAR] });
    await pretend.person.open(DELL, { active: false });
    await pretend.tick(LIMIT - MINUTE);
    await pretend.person.sound(idOf(DELL), true);
    await pretend.person.sound(idOf(DELL), false);
    await pretend.tick(MINUTE);
    expect(await listed()).toEqual([
      `${ACME} open`,
      `${BIRCH} waits: text`,
      `${CEDAR} waits: text`,
      `${DELL} open`,
    ]);
    expect(await ask({ do: "close-waiting" })).toEqual({ ok: true, undo: expect.any(String) });
    await pretend.settle();
    expect(urls()).toEqual([ACME, DELL]);
    const closed = await (await openStore()).closed();
    expect(closed.map(({ url, why, closedAt }) => ({ url, why, closedAt }))).toEqual(
      expect.arrayContaining(
        [BIRCH, CEDAR].map((url) => ({
          url,
          why: { kind: "unused", ms: LIMIT },
          closedAt: NOON + LIMIT,
        })),
      ),
    );
    expect(closed).toHaveLength(2);
    expect(pretend.badge()).toBe("");
  });

  test("closes a page that would ask, without a question or a change of the tab in front", async () => {
    await begin([BIRCH], { texts: [BIRCH] });
    pretend.asksBeforeLeaving(idOf(BIRCH));
    await pretend.tick(LIMIT);
    await ask({ do: "close-waiting" });
    expect(pretend.tabs().map(({ url, active }) => [url, active])).toEqual([[ACME, true]]);
  });

  test("can be undone: each tab is back in its place and group, and has its whole limit", async () => {
    const trip = { title: "Trip" };
    await begin([{ url: BIRCH, group: trip }, { url: CEDAR, group: trip }, DELL], {
      texts: [BIRCH, DELL],
    });
    await pretend.person.sound(idOf(CEDAR), true);
    // Each place only fits once the tabs before it are back.
    await pretend.person.move(idOf(DELL), 1);
    await pretend.tick(LIMIT);
    const before = pretend.tabs().map(({ url, group }) => [url, group]);
    expect(before.map(([url]) => url)).toEqual([ACME, DELL, BIRCH, CEDAR]);
    const answer = await ask({ do: "close-waiting" });
    if (!answer.ok || answer.undo === null) throw new Error("There is no undo.");
    await pretend.settle();
    expect(urls()).toEqual([ACME, CEDAR]);
    expect(await ask({ do: "undo", id: answer.undo })).toMatchObject({ ok: true });
    await pretend.settle();
    expect(pretend.tabs().map(({ url, group }) => [url, group])).toEqual(before);
    await pretend.tick(LIMIT - 1);
    expect(await listed()).toEqual([ACME, BIRCH, CEDAR, DELL].map((url) => `${url} open`));
  });

  test("can be undone when it closed a whole group", async () => {
    const trip = { title: "Trip" };
    await begin(
      [
        { url: BIRCH, group: trip },
        { url: CEDAR, group: trip },
      ],
      { access: false },
    );
    await pretend.tick(LIMIT);
    const answer = await ask({ do: "close-waiting" });
    if (!answer.ok || answer.undo === null) throw new Error("There is no undo.");
    expect(urls()).toEqual([ACME]);
    await ask({ do: "undo", id: answer.undo });
    await pretend.settle();
    expect(pretend.tabs().map(({ url, group }) => [url, group])).toEqual([
      [ACME, null],
      [BIRCH, "Trip"],
      [CEDAR, "Trip"],
    ]);
    const groups = new Set((await openTabs()).flatMap(({ group }) => group?.id ?? []));
    expect(groups.size).toBe(1);
  });

  test("can be undone for dormant tabs, which still wake when the person goes to them", async () => {
    await begin([BIRCH, CEDAR], { access: false });
    await save({ dormantAfter: HOUR });
    await pretend.tick(LIMIT);
    const shown = () => pretend.tabs().map(({ url, group }) => [url, group]);
    const dormant = [
      [ACME, null],
      [BIRCH, "Dormant 2"],
      [CEDAR, "Dormant 2"],
    ];
    expect(shown()).toEqual(dormant);
    expect(pretend.badge()).toBe("2");
    const answer = await ask({ do: "close-waiting" });
    if (!answer.ok || answer.undo === null) throw new Error("There is no undo.");
    await ask({ do: "undo", id: answer.undo });
    await pretend.settle();
    expect(shown()).toEqual(dormant);
    await pretend.person.go(idOf(CEDAR));
    expect(shown()).toContainEqual([CEDAR, null]);
    expect(shown()).toContainEqual([BIRCH, "Dormant 1"]);
  });

  test.each<[string, () => unknown]>([
    ["is pinned", () => chromeTabs.setPinned(idOf(BIRCH), true)],
    ["is gone to", () => chromeTabs.goToTab(idOf(BIRCH))],
    ["begins to play", () => void pretend.person.sound(idOf(BIRCH), true)],
  ])(
    "leaves a tab that %s at that moment, and Undo brings back only the others",
    async (_, change) => {
      await begin([BIRCH, CEDAR], { texts: [BIRCH, CEDAR] });
      await pretend.tick(LIMIT);
      const real = chromeTabs.unloadTab;
      let isFirst = true;
      vi.spyOn(chromeTabs, "unloadTab").mockImplementation(async (tabId) => {
        if (isFirst) await change();
        isFirst = false;
        return real(tabId);
      });
      const answer = await ask({ do: "close-waiting" });
      await pretend.settle();
      expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${CEDAR} unused`]);
      const undo = await (await openStore()).undo();
      expect(answer).toEqual({ ok: true, undo: undo?.id, partial: true });
      expect(undo?.before.map(({ url }) => url)).toEqual([CEDAR]);
    },
  );

  test("leaves a tab whose limit has become longer since it was asked about", async () => {
    await begin([BIRCH], { texts: [BIRCH] });
    await pretend.tick(LIMIT);
    await save({ closeAfter: DAY });
    expect(await ask({ do: "close-waiting" })).toEqual({ ok: true, undo: null });
    await pretend.settle();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
  });

  test("copes with a tab that has just gone", async () => {
    await begin([BIRCH, CEDAR], { texts: [BIRCH, CEDAR] });
    await pretend.tick(LIMIT);
    void pretend.person.close(idOf(BIRCH));
    expect(await ask({ do: "close-waiting" })).toMatchObject({ ok: true });
    await pretend.settle();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} person`, `${CEDAR} unused`]);
  });

  test("offers Undo when the batch takes longer than an ordinary popup action", async () => {
    await begin([BIRCH, CEDAR], { access: false });
    await pretend.tick(LIMIT);
    const real = chromeTabs.unloadTab;
    const reached = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const last = idOf(CEDAR);
    vi.spyOn(chromeTabs, "unloadTab").mockImplementation(async (tabId) => {
      if (tabId === last) {
        reached.resolve();
        await release.promise;
      }
      return real(tabId);
    });
    const answered = answerTo({ do: "close-waiting" });
    await reached.promise;
    await pretend.tick(10_001);
    release.resolve();
    expect(await answered).toEqual({ ok: true, undo: expect.any(String) });
    expect(urls()).toEqual([ACME]);
  });

  test.each([false, true])(
    "keeps Undo after a later close save fails (Undo update also fails: %s)",
    async (undoUpdateFails) => {
      await begin([BIRCH, CEDAR, DELL], { access: false });
      await pretend.tick(LIMIT);
      const removed = chromeTabs.removeTab;
      vi.spyOn(chromeTabs, "removeTab").mockImplementationOnce(async (tabId) => {
        await removed(tabId);
        // The next write records the first close. The one after marks the second tab.
        pretend.fail("save", "The disk is full.", 1);
        if (undoUpdateFails) pretend.fail("save", "The disk is still full.");
      });
      const answer = await ask({ do: "close-waiting" });
      expectLogged(1);
      expect(await listed()).toEqual([
        `${ACME} open`,
        `${BIRCH} unused`,
        `${CEDAR} waits: unknown`,
        `${DELL} waits: unknown`,
      ]);
      expect(answer).toEqual({ ok: true, undo: expect.any(String), partial: true });
      const store = await openStore();
      expect((await store.undo())?.before.map(({ url }) => url)).toEqual(
        undoUpdateFails ? [BIRCH, CEDAR, DELL] : [BIRCH],
      );
      const cedarId = idOf(CEDAR);
      await pretend.person.group([cedarId], "Trip");
      if (!answer.ok || answer.undo === null) throw new Error("There is no undo.");
      expect(await ask({ do: "undo", id: answer.undo })).toEqual({ ok: true, undo: null });
      await pretend.settle();
      expect(urls()).toEqual([ACME, BIRCH, CEDAR, DELL]);
      expect(pretend.tabs()).toContainEqual(
        expect.objectContaining({ tabId: cedarId, group: "Trip" }),
      );
      expect((await recordOf(CEDAR)).waiting?.why).toBe("unknown");
      expect((await recordOf(DELL)).waiting?.why).toBe("unknown");
    },
  );

  test("closes nothing when it can't be saved, and says so", async () => {
    await begin([BIRCH], { texts: [BIRCH] });
    await pretend.tick(LIMIT);
    pretend.fail("save", "The disk is full.");
    vi.mocked(console.error).mockClear();
    const answer = await ask({ do: "close-waiting" });
    expect(answer.ok).toBe(false);
    expectLogged(1);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: text`]);
    expect(urls()).toEqual([ACME, BIRCH]);
  });

  test.each([1, 2, 3])("a stop after save %i shows each tab once", async (nth) => {
    await begin([BIRCH, CEDAR], { texts: [BIRCH, CEDAR] });
    await pretend.tick(LIMIT);
    const store = await import("../../chrome/changes");
    let saves = 0;
    const real = store.announce;
    vi.spyOn(store, "announce").mockImplementation((changed) => {
      real(changed);
      if (++saves === nth) pretend.stop();
    });
    await ask({ do: "close-waiting" });
    vi.mocked(store.announce).mockRestore();
    await start();
    const open = new Set(urls());
    const shown = await listed();
    expect(shown.map((each) => each.split(" ")[0])).toEqual([ACME, BIRCH, CEDAR]);
    for (const url of [BIRCH, CEDAR]) {
      const isListedOpen = !shown.includes(`${url} unused`);
      expect([url, isListedOpen]).toEqual([url, open.has(url)]);
    }
  });

  test.each([
    ["because of a drag", "removeTab", DRAGGING, "dragging"],
    ["for another reason", "removeTab", "Chrome refused.", "failed"],
  ] as const)(
    "says so when Chrome refuses %s, and offers no Undo",
    async (_, call, why, problem) => {
      await begin([BIRCH], { texts: [BIRCH] });
      await pretend.tick(LIMIT);
      vi.spyOn(chromeTabs, call).mockRejectedValue(new Error(why));
      expect(await ask({ do: "close-waiting" })).toEqual({ ok: false, problem });
      expect(await (await openStore()).undo()).toBeNull();
      expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: text`]);
    },
  );

  test("keeps a tab Chrome won't unload in the question", async () => {
    await begin([BIRCH], { texts: [BIRCH] });
    await pretend.tick(LIMIT);
    pretend.fail("tabs.discard");
    expect(await ask({ do: "close-waiting" })).toEqual({ ok: false, problem: "failed" });
    await pretend.settle();
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: text`]);
    expect(await ask({ do: "close-waiting" })).toMatchObject({ ok: true });
    expect(urls()).toEqual([ACME]);
  });
});

describe("Keep all", () => {
  test("gives each waiting tab its whole limit again, and no other tab", async () => {
    await begin([BIRCH, CEDAR], { access: false });
    await pretend.tick(HOUR);
    await pretend.person.open(DELL, { active: false });
    await pretend.tick(HOUR + 30 * MINUTE);
    expect(pretend.badge()).toBe("2");
    expect(await ask({ do: "keep-waiting" })).toEqual({ ok: true, undo: null });
    await pretend.settle();
    expect(pretend.badge()).toBe("");
    expect(await listed()).toEqual([ACME, BIRCH, CEDAR, DELL].map((url) => `${url} open`));
    const kept = NOON + LIMIT + 30 * MINUTE;
    expect((await recordOf(BIRCH)).lastUsed).toBe(kept);
    expect((await recordOf(CEDAR)).lastUsed).toBe(kept);
    expect((await recordOf(DELL)).lastUsed).toBe(NOON + HOUR);

    await pretend.tick(LIMIT - 1);
    expect(await listed()).toEqual([
      `${ACME} open`,
      `${BIRCH} open`,
      `${CEDAR} open`,
      `${DELL} waits: unknown`,
    ]);
    await pretend.tick(1);
    expect(pretend.badge()).toBe("3");
  });

  test("closes an empty page only once its limit has passed again", async () => {
    await begin([BIRCH], { texts: [BIRCH] });
    await pretend.tick(LIMIT);
    await ask({ do: "keep-waiting" });
    pretend.frames(idOf(BIRCH), [false]);
    await pretend.tick(LIMIT - 1);
    expect(urls()).toEqual([ACME, BIRCH]);
    await pretend.tick(1);
    expect(urls()).toEqual([ACME]);
  });

  test("changes nothing when it can't be saved, and says so", async () => {
    await begin([BIRCH], { texts: [BIRCH] });
    await pretend.tick(LIMIT);
    pretend.fail("save", "The disk is full.");
    expect(await ask({ do: "keep-waiting" })).toMatchObject({ ok: false });
    expectLogged(1);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} waits: text`]);
  });
});
