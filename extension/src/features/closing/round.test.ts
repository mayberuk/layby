import { newSettings, newShared, type Rule, type Shared } from "@layby/shared";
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
import { openStore } from "../../chrome/store";
import * as chromeTabs from "../../chrome/tabs";
import * as timers from "../../chrome/timers";
import * as watching from "../../chrome/watch";
import { startFeatures } from "../../testing/features";
import type { Feature } from "../../tabs/feature";
import type { OpenTab } from "../../tabs/saved-tab";
import { startBackground } from "../../tabs/start";
import { type PretendChrome, type PretendTab, pretendChrome } from "../../testing/pretend-chrome";
import { extensionOrigin } from "../../testing/runtime";
import type { Reason } from "../../tabs/closing";
import { mayCloseUnused, mayCloseWaiting } from "./may-close";
import { closingFeature } from "./round";

const NOON = Date.UTC(2026, 11, 29, 12);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const DELL = "https://dell.example/";
const BLANK = "chrome://newtab/";

/** So that only closing happens, 2 hours after a tab was last used. */
const twoHours: Partial<Shared> = { dormantAfter: null, closeAfter: 2 * HOUR };

const closeRule = (site: string, close: number | null): Rule => ({
  id: site,
  when: "tab",
  any: false,
  conditions: [{ look: "site", value: site }],
  then: { close },
});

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

/** Every feature unless given a list, because the hardest faults hide where they meet. */
const start = (list?: Feature[]) =>
  pretend.start(() => (list ? startBackground(list) : startFeatures()));

type Setup = {
  shared?: Partial<Shared>;
  installedAt?: number;
  list?: Feature[];
  /** Whether Layby has access to websites, which it needs to know that a page holds no text. */
  access?: boolean;
};

/** Opens these windows at noon. The first tab of each is in front, and Layby was installed long ago. */
async function begin(
  windows: (string | PretendTab)[][],
  { shared = {}, installedAt = NOON - 30 * DAY, list, access = true }: Setup = {},
): Promise<void> {
  pretend = pretendChrome({
    now: NOON,
    windows: windows.map((tabs) =>
      tabs.map((tab) => (typeof tab === "string" ? { url: tab } : tab)),
    ),
  });
  pretend.pageAccess(access);
  await saveSettings({
    ...newSettings(installedAt),
    shared: { ...newShared(), ...shared },
  });
  await start(list);
}

const urls = () => pretend.tabs().map((tab) => tab.url);
const front = () =>
  pretend
    .tabs()
    .filter((tab) => tab.active)
    .map((tab) => tab.url);

function idOf(url: string): number {
  const found = pretend.tabs().find((tab) => tab.url === url);
  if (!found) throw new Error(`No tab shows ${url}.`);
  return found.tabId;
}

/** Every address with where it is, so that a tab in both lists or in neither shows up. */
async function listed(): Promise<string[]> {
  const store = await openStore();
  const [open, closed] = [await store.open(), await store.closed()];
  return [
    ...open.map((tab) => `${tab.url} open`),
    ...closed.map((tab) => `${tab.url} ${tab.why.kind}`),
  ].sort();
}

async function recordOf(url: string): Promise<OpenTab> {
  const found = (await (await openStore()).open()).find((tab) => tab.url === url);
  if (!found) throw new Error(`No record of ${url}.`);
  return found;
}

const closedTabs = async () => (await openStore()).closed();

/** The tabs Layby asks the person about, with the reason. */
const waiting = async () =>
  (await (await openStore()).open())
    .flatMap((tab) => (tab.waiting ? [`${tab.url} ${tab.waiting.why}`] : []))
    .sort();

/** Does something straight before or after Chrome unloads the `nth` tab. */
function atUnload(when: "before" | "after", act: () => unknown, nth = 1): void {
  const real = chromeTabs.unloadTab;
  let calls = 0;
  vi.spyOn(chromeTabs, "unloadTab").mockImplementation(async (tabId) => {
    const isNow = ++calls === nth;
    if (isNow && when === "before") await act();
    const unloaded = await real(tabId);
    if (isNow && when === "after") await act();
    return unloaded;
  });
}

describe("a tab past its limit", () => {
  test("closes within a minute of 3 days, and is listed with that reason", async () => {
    await begin([[ACME, BIRCH]]);
    await pretend.tick(3 * DAY - MINUTE);
    expect(urls()).toEqual([ACME, BIRCH]);

    await pretend.tick(2 * MINUTE);
    expect(urls()).toEqual([ACME]);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
    const [closed] = await closedTabs();
    expect(closed?.why).toEqual({ kind: "unused", ms: 3 * DAY });
    expect(closed?.closedAt).toBeGreaterThanOrEqual(NOON + 3 * DAY);
    expect(closed?.closedAt).toBeLessThanOrEqual(NOON + 3 * DAY + MINUTE);
    expect(await (await openStore()).undo()).toBeNull();
  });

  test("closes by the limit of its rule, or never if the rule says so", async () => {
    const rules = [closeRule("birch.example", 2 * HOUR), closeRule("cedar.example", null)];
    await begin([[ACME, BIRCH, CEDAR]], { shared: { rules } });
    await pretend.tick(2 * HOUR);
    expect(urls()).toEqual([ACME, CEDAR]);
    expect((await closedTabs())[0]?.why).toEqual({ kind: "unused", ms: 2 * HOUR });
    await pretend.tick(30 * DAY);
    expect(urls()).toEqual([ACME, CEDAR]);
  });

  test("counts from when the person left it", async () => {
    await begin([[ACME, BIRCH]], { shared: twoHours });
    await pretend.tick(HOUR);
    await pretend.person.go(idOf(BIRCH));
    await pretend.tick(5 * HOUR);
    expect(await listed()).toEqual([`${ACME} unused`, `${BIRCH} open`]);
    await pretend.person.open(CEDAR);
    await pretend.tick(2 * HOUR - 1);
    expect(urls()).toEqual([BIRCH, CEDAR]);
    await pretend.tick(1);
    expect(urls()).toEqual([CEDAR]);
  });

  test("closes with 40 others, each listed once", async () => {
    const many = Array.from({ length: 40 }, (_, at) => `https://site-${at + 10}.example/`);
    await begin([[ACME, ...many]], { shared: twoHours });
    await pretend.tick(2 * HOUR);
    expect(urls()).toEqual([ACME]);
    expect(await listed()).toEqual([`${ACME} open`, ...many.map((url) => `${url} unused`)]);
  });

  test("closes on time when Chrome lost the timer and the code started again", async () => {
    await begin([[ACME, BIRCH]], { shared: twoHours });
    await pretend.tick(HOUR);
    await timers.clearTimer("check");
    pretend.stop();
    await start();
    await pretend.tick(HOUR);
    expect(urls()).toEqual([ACME]);
  });

  test("closes without a question when its page would ask, and nothing else comes to the front", async () => {
    await begin([[ACME, BIRCH, CEDAR], [DELL]], { shared: twoHours });
    pretend.asksBeforeLeaving(idOf(BIRCH));
    const seen: string[][] = [];
    chromeTabs.onTabChange(() => void seen.push(front()));
    await pretend.tick(2 * HOUR);
    expect(urls()).toEqual([ACME, DELL]);
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen.map((each) => each.join(" ")))).toEqual(new Set([`${ACME} ${DELL}`]));
  });

  test("stays open when Chrome won't unload it, and is tried again after an hour", async () => {
    await begin([[ACME, BIRCH]], { shared: twoHours });
    pretend.fail("tabs.discard");
    await pretend.tick(2 * HOUR);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    await pretend.tick(HOUR - 1);
    expect(urls()).toEqual([ACME, BIRCH]);
    await pretend.tick(1);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
  });
});

test("Layby's own pages never go dormant or close, whatever the rules say", async () => {
  const rules = `${extensionOrigin}rules.html`;
  await begin([[ACME, rules, BLANK]]);
  await pretend.tick(12 * HOUR);
  expect(pretend.tabs().map(({ url, group }) => [url, group])).toEqual([
    [ACME, null],
    [rules, null],
    [BLANK, "Dormant 1"],
  ]);
  await saveSettings({
    ...newSettings(NOON - 30 * DAY),
    shared: { ...newShared(), rules: [closeRule(new URL(rules).hostname, 2 * HOUR)] },
  });
  await pretend.tick(30 * DAY);
  expect(urls()).toEqual([ACME, rules, BLANK]);
  // Chrome lets nothing look inside its own pages.
  expect(await waiting()).toEqual([`${BLANK} unknown`]);
});

// Chrome leaves these unloaded until someone looks at them, so when their time comes Layby can't
// tell what they hold and asks.
describe("tabs the person brings back with their window", () => {
  test.each([
    [
      "while another window is open",
      [[DELL], [ACME, BIRCH, { url: CEDAR, group: { title: "Trip" } }]],
    ],
    ["when it was the last one", [[ACME, BIRCH, { url: CEDAR, group: { title: "Trip" } }]]],
  ] as [string, (string | PretendTab)[][]][])(
    "count as used then, so none is asked about for another 3 days (%s)",
    async (_, windows) => {
      await begin(windows);
      const closing = pretend.tabs().find(({ url }) => url === BIRCH)!.windowId;
      await pretend.person.closeWindow(closing);
      await pretend.tick(4 * DAY);
      await pretend.person.reopenLast();
      const here = urls();
      expect(here).toEqual(expect.arrayContaining([ACME, BIRCH, CEDAR]));
      await pretend.tick(3 * DAY - 1);
      expect(await waiting()).toEqual([]);
      await pretend.tick(1);
      expect(await waiting()).toEqual([`${BIRCH} unknown`, `${CEDAR} unknown`]);
      expect(urls().toSorted()).toEqual(here.toSorted());
    },
  );

  test("have their whole limit when Layby closed them and they're reopened quickly", async () => {
    await begin([[ACME, BIRCH, CEDAR, DELL]], { shared: twoHours });
    await pretend.tick(2 * HOUR);
    expect(urls()).toEqual([ACME]);
    const reopened = [1, 2, 3].map(() => pretend.person.reopenLast());
    await Promise.all(reopened);
    const here = [ACME, BIRCH, CEDAR, DELL];
    expect(urls().toSorted()).toEqual(here);
    await pretend.tick(2 * HOUR - 1);
    expect(urls().toSorted()).toEqual(here);
    await pretend.tick(1);
    expect(urls()).toEqual(front());
  });

  test("have their whole limit after playing for hours, though they're back in a minute", async () => {
    await begin([[ACME], [BIRCH, { url: CEDAR, audible: true }]], { shared: twoHours });
    await pretend.tick(5 * HOUR);
    await pretend.person.closeWindow(pretend.tabs().find(({ url }) => url === CEDAR)!.windowId);
    await pretend.tick(MINUTE);
    await pretend.person.reopenLast();
    await pretend.tick(2 * HOUR - 1);
    expect(await waiting()).toEqual([]);
    await pretend.tick(1);
    expect(await waiting()).toEqual([`${CEDAR} unknown`]);
    expect(urls()).toEqual([ACME, BIRCH, CEDAR]);
  });

  test("have their whole limit when Clear all has made Layby forget them", async () => {
    await begin([[ACME], [BIRCH, CEDAR]]);
    await pretend.person.go(idOf(CEDAR));
    await pretend.person.go(idOf(BIRCH));
    await pretend.person.closeWindow(pretend.tabs().find(({ url }) => url === CEDAR)!.windowId);
    expect(await ask({ do: "clear" })).toMatchObject({ ok: true });
    await pretend.tick(4 * DAY);
    await pretend.person.reopenLast();
    await pretend.tick(3 * DAY - 1);
    expect(await waiting()).toEqual([]);
    await pretend.tick(1);
    expect(await waiting()).toEqual([`${CEDAR} unknown`]);
    expect(urls()).toEqual([ACME, BIRCH, CEDAR]);
  });
});

describe("after Chrome starts", () => {
  test("a tab in front until Chrome quit has its whole time from then", async () => {
    await begin([[ACME, BIRCH]]);
    await pretend.tick(4 * DAY);
    pretend.quit();
    await pretend.restart({ restore: true });
    // Something else is in front by the time Layby looks, such as a link that started Chrome.
    void pretend.person.open(CEDAR);
    await start();
    await pretend.tick(3 * DAY - 1);
    expect(urls()).toEqual(expect.arrayContaining([ACME, CEDAR]));
    await pretend.tick(1);
    expect(urls()).toEqual([CEDAR]);
  });

  test("unused time isn't reset, but what is overdue waits 2 hours", async () => {
    // Birch is overdue after a day, and Cedar an hour after the start.
    const shared = {
      dormantAfter: null,
      closeAfter: DAY,
      rules: [closeRule("cedar.example", 3 * DAY)],
    };
    await begin([[ACME, BIRCH, CEDAR]], { shared });
    await pretend.tick(23 * HOUR);
    pretend.quit();
    pretend.sleep(2 * DAY);
    await pretend.restart({ restore: true });
    await start();

    // Chrome leaves the restored tabs unloaded, so Layby can't tell what they hold and asks.
    await pretend.tick(HOUR - 1);
    expect(await waiting()).toEqual([]);
    await pretend.tick(1);
    expect(await waiting()).toEqual([`${CEDAR} unknown`]);
    await pretend.tick(HOUR - 1);
    expect(await waiting()).toEqual([`${CEDAR} unknown`]);
    await pretend.tick(1);
    expect(await waiting()).toEqual([`${BIRCH} unknown`, `${CEDAR} unknown`]);
    expect(urls()).toEqual([ACME, BIRCH, CEDAR]);
  });
});

describe("after the computer wakes", () => {
  const sleep = 2 * DAY + 23 * HOUR;

  test.each<[string, () => Promise<unknown>]>([
    [
      "and the timer is first",
      async () => {
        pretend.sleep(sleep);
        await pretend.settle();
      },
    ],
    [
      "and a tab event comes before the timer",
      async () => {
        const opening = pretend.person.open(DELL, { active: false });
        pretend.sleep(sleep);
        await opening;
      },
    ],
    [
      "and the code had stopped",
      async () => {
        pretend.stop();
        pretend.sleep(sleep);
        await start();
      },
    ],
  ])("what is overdue waits 2 hours, %s", async (_, wake) => {
    const shared = {
      dormantAfter: null,
      closeAfter: DAY,
      rules: [closeRule("cedar.example", 3 * DAY)],
    };
    await begin([[ACME, BIRCH, CEDAR]], { shared });
    await wake();
    const has = (url: string) => urls().includes(url);
    await pretend.tick(HOUR - 1);
    expect([has(BIRCH), has(CEDAR)]).toEqual([true, true]);
    await pretend.tick(1);
    expect([has(BIRCH), has(CEDAR)]).toEqual([true, false]);
    await pretend.tick(HOUR - 1);
    expect(has(BIRCH)).toBe(true);
    await pretend.tick(1);
    expect(has(BIRCH)).toBe(false);
  });

  test("in the middle of closing, the tabs still open wait 2 hours", async () => {
    await begin([[ACME, BIRCH, CEDAR]], { shared: twoHours });
    atUnload("before", () => pretend.sleep(DAY), 2);
    await pretend.tick(2 * HOUR);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`, `${CEDAR} open`]);
    // `tick` puts the clock back to where it would be without the sleep.
    await pretend.tick(DAY + 2 * HOUR - 1);
    expect(urls()).toEqual([ACME, CEDAR]);
    await pretend.tick(1);
    expect(urls()).toEqual([ACME]);
  });

  test("while another feature had its round, what is overdue waits 2 hours", async () => {
    let isAsleep = false;
    const slow: Feature = {
      name: "slow",
      async round() {
        if (!isAsleep) return false;
        isAsleep = false;
        pretend.sleep(DAY);
        return true;
      },
    };
    await begin([[ACME, BIRCH]], { shared: twoHours, list: [slow, closingFeature] });
    await pretend.tick(HOUR);
    isAsleep = true;
    await ask({ do: "look" });
    await pretend.settle();
    expect(urls()).toEqual([ACME, BIRCH]);
    await pretend.tick(2 * HOUR - 1);
    expect(urls()).toEqual([ACME, BIRCH]);
    await pretend.tick(1);
    expect(urls()).toEqual([ACME]);
  });
});

test("nothing closes in the first seven days, and then what is overdue does", async () => {
  await begin([[ACME, BIRCH]], { installedAt: NOON });
  await pretend.tick(7 * DAY - MINUTE);
  expect(urls()).toEqual([ACME, BIRCH]);
  expect(await closedTabs()).toEqual([]);
  await pretend.tick(2 * MINUTE);
  expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
});

describe("a tab that never closes", () => {
  test("is one that is pinned, kept, playing, or in front in any window", async () => {
    const elm = "https://elm.example/";
    await begin(
      [
        [
          { url: BIRCH, pinned: true },
          { url: ACME, active: true },
          CEDAR,
          { url: DELL, audible: true },
        ],
        [elm],
      ],
      { shared: twoHours },
    );
    await ask({ do: "keep", key: (await recordOf(CEDAR)).key, kept: true });
    await pretend.tick(30 * DAY);
    expect(urls()).toEqual([BIRCH, ACME, CEDAR, DELL, elm]);
    expect(await closedTabs()).toEqual([]);
  });

  test.each([
    ["the last one open", [[ACME]]],
    ["the last one in each window", [[ACME], [BIRCH]]],
  ])("is %s", async (_, windows) => {
    await begin(windows, { shared: twoHours });
    await pretend.tick(30 * DAY);
    expect(urls()).toEqual(windows.flat());
  });

  test("until it stops playing, when it gets its whole limit again", async () => {
    await begin([[ACME, { url: BIRCH, audible: true }]], { shared: twoHours });
    await pretend.tick(DAY);
    await pretend.person.sound(idOf(BIRCH), false);
    await pretend.tick(2 * HOUR - 1);
    expect(urls()).toEqual([ACME, BIRCH]);
    await pretend.tick(1);
    expect(urls()).toEqual([ACME]);
  });
});

describe("a tab whose time has come stays open", () => {
  test.each<[string, () => Promise<unknown>]>([
    ["pinned", () => pretend.person.pin(idOf(BIRCH), true)],
    ["kept", async () => ask({ do: "keep", key: (await recordOf(BIRCH)).key, kept: true })],
    ["current", () => pretend.person.go(idOf(BIRCH))],
    ["audible", () => pretend.person.sound(idOf(BIRCH), true)],
  ])("because it became %s after its timer was set", async (_, change) => {
    await begin([[ACME, BIRCH]], { shared: twoHours });
    await pretend.tick(2 * HOUR - 1);
    await change();
    await pretend.tick(HOUR);
    expect(urls()).toContain(BIRCH);
    expect(await closedTabs()).toEqual([]);
  });

  describe.each(["before", "after"] as const)("because just %s it was unloaded", (when) => {
    test.each<[string, () => unknown]>([
      ["it was pinned", () => chromeTabs.setPinned(idOf(BIRCH), true)],
      ["the person went to it", () => chromeTabs.goToTab(idOf(BIRCH))],
      ["it began to play", () => void pretend.person.sound(idOf(BIRCH), true)],
    ])("%s", async (_, change) => {
      await begin([[ACME, BIRCH, CEDAR]], { shared: twoHours });
      atUnload(when, change);
      await pretend.tick(2 * HOUR);
      expect(urls().toSorted()).toEqual([ACME, BIRCH]);
      expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`, `${CEDAR} unused`]);
      expect((await recordOf(BIRCH)).leaving).toBeNull();
    });
  });
});

test.each([
  ["nothing has changed", {}, true],
  ["it is pinned", { pinned: true }, false],
  ["it is in front", { active: true }, false],
  ["it is playing", { audible: true }, false],
])("what Chrome shows decides over an older record, when %s", async (_, change, expected) => {
  let mayClose: boolean[] = [];
  const asking: Feature = {
    name: "asking",
    async round(round) {
      const tab = round.saved.find(({ url }) => url === BIRCH);
      const live = round.live.find(({ url }) => url === BIRCH);
      if (!tab || !live) throw new Error("Birch isn't open.");
      const shown = { ...live, ...change };
      const waiting = { at: round.now, url: BIRCH, why: "text" as const };
      const reasons = new Map<string, Reason>([[tab.key, { kind: "unused", ms: 2 * HOUR }]]);
      mayClose = [
        mayCloseUnused(round, reasons)(tab, shown, round.live, round.now, round.saved),
        mayCloseWaiting(round, reasons)(
          { ...tab, waiting },
          shown,
          round.live,
          round.now,
          round.saved,
        ),
      ];
      return false;
    },
  };
  await begin([[ACME, BIRCH]], { shared: twoHours, list: [asking] });
  await pretend.tick(2 * HOUR);
  await ask({ do: "look" });
  await pretend.settle();
  expect(mayClose).toEqual([expected, expected]);
});

describe("a change to the limits that makes a tab overdue", () => {
  const sooner = { type: "limits", dormantAfter: null, closeAfter: 2 * HOUR } as const;

  test("still gives it 15 minutes", async () => {
    await begin([[ACME, BIRCH]]);
    await pretend.tick(5 * HOUR);
    await ask({ do: "edit", edit: sooner });
    await pretend.tick(15 * MINUTE - 1);
    expect(urls()).toEqual([ACME, BIRCH]);
    await pretend.tick(1);
    expect(urls()).toEqual([ACME]);
  });

  test("closes nothing once it's undone", async () => {
    await begin([[ACME, BIRCH]]);
    await pretend.tick(5 * HOUR);
    const answer = await ask({ do: "edit", edit: sooner });
    if (!answer.ok || answer.undo === null) throw new Error("The edit changed nothing.");
    await pretend.tick(9 * MINUTE);
    await ask({ do: "undo", id: answer.undo });
    await pretend.tick(DAY);
    expect(urls()).toEqual([ACME, BIRCH]);
  });
});

describe("when something goes wrong", () => {
  test("a failed save leaves the tab open, and it closes a minute later", async () => {
    await begin([[ACME, BIRCH]], { shared: twoHours });
    pretend.fail("save", "The disk is full.");
    await pretend.tick(2 * HOUR);
    expectLogged(1);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    await pretend.tick(MINUTE);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
  });

  test.each([
    ["saving", "save", "after", true, "unused"],
    // Nobody can look inside an unloaded page, so Layby has to ask about it.
    ["unloading", "tabs.discard", "after", true, "open"],
    ["removing", "tabs.remove", "after", false, "unused"],
  ] as const)(
    "a stop after %s shows each tab once, and the rest still close",
    async (_, call, when, isLeft, birch) => {
      await begin([[ACME, BIRCH, CEDAR]], { shared: twoHours });
      pretend.stopAt(call, when);
      await pretend.tick(2 * HOUR);
      expect(urls()).toEqual(isLeft ? [ACME, BIRCH, CEDAR] : [ACME, CEDAR]);

      await start();
      expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} ${birch}`, `${CEDAR} unused`]);
      expect(urls()).toEqual(birch === "open" ? [ACME, BIRCH] : [ACME]);
      expect(await waiting()).toEqual(birch === "open" ? [`${BIRCH} unknown`] : []);
    },
  );

  test("a tab the person closes at that moment is listed once", async () => {
    await begin([[ACME, BIRCH]], { shared: twoHours });
    atUnload("before", () => void pretend.person.close(idOf(BIRCH)));
    await pretend.tick(2 * HOUR);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
  });

  test.each([
    [
      "because of a drag, it's tried again a second later",
      "Tabs cannot be edited right now (user may be dragging a tab).",
      1000,
      0,
    ],
    // Twice, because unloading the tab the first time causes an event.
    ["for another reason, it's tried again a minute later", "Chrome refused.", MINUTE, 2],
  ])("and Chrome won't close a tab %s", async (_, message, wait, errors) => {
    await begin([[ACME, BIRCH]], { shared: twoHours });
    const refusing = vi.spyOn(chromeTabs, "removeTab").mockRejectedValue(new Error(message));
    await pretend.tick(2 * HOUR);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} open`]);
    expectLogged(errors);
    refusing.mockRestore();
    await pretend.tick(wait - 1);
    expect(urls()).toEqual([ACME, BIRCH]);
    await pretend.tick(1);
    expect(await listed()).toEqual([`${ACME} open`, `${BIRCH} unused`]);
  });
});

test("a round with nothing to close sets no timer again and saves nothing", async () => {
  await begin([[ACME, BIRCH, { url: CEDAR, group: { title: "Trees" } }]]);
  await pretend.tick(HOUR);
  const store = await openStore();
  const before = await store.open();
  const calls = [
    vi.spyOn(timers, "setTimer"),
    vi.spyOn(watching, "saveWatch"),
    vi.spyOn(chromeTabs, "unloadTab"),
  ];
  await ask({ do: "look" });
  await pretend.settle();
  for (const call of calls) expect(call).not.toHaveBeenCalled();
  expect(await store.open()).toEqual(before);
});
