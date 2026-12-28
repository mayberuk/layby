import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { type PretendChrome, type PretendTab, pretendChrome } from "../testing/pretend-chrome";
import { openRules } from "./pages";
import {
  goToTab,
  groupTabs,
  liveTabs,
  moveGroup,
  moveTab,
  onTabChange,
  openInFront,
  openTab,
  type Place,
  placeTab,
  refusal,
  type Refusal,
  removeTab,
  setGroup,
  setPinned,
  type TabChange,
  unloadTab,
} from "./tabs";
import { onTimer, soon } from "./timers";
import { markToolbar, onSnoozeKey, openPopup, popupView } from "./toolbar";

const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
const DOGWOOD = "https://dogwood.example/";
const MAIL = "https://mail.example/";

let pretend: PretendChrome;
const setUp = (...windows: PretendTab[][]) => {
  pretend = pretendChrome({ windows });
};
afterEach(() => {
  vi.restoreAllMocks();
  pretend.remove();
});

async function liveTab(url: string) {
  const found = (await liveTabs()).find((tab) => tab.url === url);
  if (!found) throw new Error(`No tab shows ${url}.`);
  return found;
}

async function placeOf(url: string): Promise<Place> {
  const { windowId, index, pinned, group } = await liveTab(url);
  return { windowId, index, pinned, group };
}

describe("putting a tab back in its place", () => {
  const trees = { title: "Trees", color: "green" };
  const grouped: PretendTab[] = [
    { url: MAIL, pinned: true },
    { url: ACME, group: trees },
    { url: BIRCH, group: trees },
    { url: CEDAR, group: trees },
  ];

  test("puts it in the middle of a group that still exists", async () => {
    setUp(grouped);
    const before = await liveTab(BIRCH);
    await setPinned(before.tabId, true);
    expect(await placeOf(BIRCH)).toMatchObject({ pinned: true, index: 1, group: null });

    await placeTab(before.tabId, before);
    expect(await placeOf(BIRCH)).toEqual({
      windowId: before.windowId,
      index: 2,
      pinned: false,
      group: { id: before.group?.id, title: "Trees", color: "green", collapsed: false },
    });
    expect((await placeOf(ACME)).group?.id).toBe(before.group?.id);
  });

  test("makes the group again when it has gone", async () => {
    setUp([{ url: ACME }, { url: BIRCH, group: trees }]);
    const { tabId, ...place } = await liveTab(BIRCH);
    await chrome.tabs.ungroup(tabId);
    expect(await chrome.tabGroups.query({})).toEqual([]);

    await placeTab(tabId, { ...place, group: { ...place.group!, collapsed: true } });
    const { group, ...rest } = await placeOf(BIRCH);
    expect(rest).toEqual({ windowId: place.windowId, index: 1, pinned: false });
    expect(group).toEqual({
      id: expect.any(Number) as number,
      title: "Trees",
      color: "green",
      collapsed: true,
    });
    expect(group?.id).not.toBe(place.group?.id);
  });

  test.each([
    ["is still there", [{ url: ACME, group: trees }]],
    ["has gone", []],
  ])(
    "keeps it in its group, which %s, when its old place is now inside another",
    async (_, own) => {
      setUp([
        { url: MAIL },
        { url: BIRCH, group: trees },
        ...own,
        { url: CEDAR, group: orders },
        { url: DOGWOOD, group: orders },
      ]);
      const { tabId, ...place } = await liveTab(BIRCH);
      const other = (await liveTab(CEDAR)).group!;
      await setPinned(tabId, true);
      // Its old index, 1, is now between the two tabs of Orders.
      await pretend.person.moveGroup("Orders", 1);

      await placeTab(tabId, place);

      const groupOf = async (url: string) => (await liveTab(url)).group;
      expect(await groupOf(BIRCH)).toMatchObject(trees);
      expect([await groupOf(CEDAR), await groupOf(DOGWOOD)]).toEqual([other, other]);
    },
  );

  test("takes it out of a group it wasn't in", async () => {
    setUp([{ url: ACME }, { url: BIRCH, group: trees }]);
    const { tabId, ...place } = await liveTab(BIRCH);
    await placeTab(tabId, { ...place, index: 0, group: null });
    expect(await placeOf(BIRCH)).toEqual({
      windowId: place.windowId,
      index: 0,
      pinned: false,
      group: null,
    });
  });

  test("pins it again in its old window", async () => {
    setUp([{ url: MAIL, pinned: true }, { url: ACME }], [{ url: BIRCH }, { url: CEDAR }]);
    const { windowId } = await liveTab(MAIL);
    const { tabId } = await liveTab(BIRCH);
    await placeTab(tabId, { windowId, index: 0, pinned: true, group: null });
    expect(await placeOf(BIRCH)).toEqual({ windowId, index: 0, pinned: true, group: null });
  });
});

const reasonFor = (call: Promise<unknown>) => call.then(() => "no refusal", refusal);

describe("why Chrome refused", () => {
  test("a tab or window that has gone", async () => {
    setUp([{ url: ACME }]);
    const place = { windowId: 7, index: 0, pinned: false, group: null };
    expect(await reasonFor(removeTab(7))).toBe("gone");
    expect(await reasonFor(goToTab(7))).toBe("gone");
    expect(await reasonFor(setPinned(7, true))).toBe("gone");
    expect(await reasonFor(placeTab(7, place))).toBe("gone");
    expect(await reasonFor(openTab({ url: ACME, windowId: 7 }))).toBe("gone");
  });

  test("a tab being dragged", async () => {
    setUp([{ url: ACME }]);
    const { tabId, ...place } = await liveTab(ACME);
    pretend.drag(true);
    expect(await reasonFor(removeTab(tabId))).toBe("dragging");
    expect(await reasonFor(goToTab(tabId))).toBe("dragging");
    expect(await reasonFor(setPinned(tabId, true))).toBe("dragging");
    expect(await reasonFor(placeTab(tabId, place))).toBe("dragging");
    expect(await reasonFor(openTab({ url: ACME }))).toBe("dragging");
  });

  test("an address Chrome won't open", async () => {
    setUp([{ url: ACME }]);
    expect(await reasonFor(openTab({ url: "javascript:void 0" }))).toBe("cannot-open");
    expect(await reasonFor(openTab({ url: "http://" }))).toBe("cannot-open");
    expect(pretend.tabs()).toHaveLength(1);
  });

  test("anything else", async () => {
    setUp([{ url: ACME }]);
    pretend.fail("tabs.create", "The browser is shutting down.");
    expect(await reasonFor(openTab({ url: ACME }))).toBe("failed");
  });

  test.each<[string, Refusal]>([
    ['Illegal URL: "http://".', "cannot-open"],
    ["Cannot navigate to a devtools:// page without debugger permission.", "cannot-open"],
    ["I'm afraid I can't do that.", "cannot-open"],
    ["Not allowed to load local resource: file:///notes.txt", "cannot-open"],
    ["No group with id: 7.", "gone"],
    ["The browser is shutting down.", "failed"],
  ])("Chrome's words '%s' mean %s", (message, expected) => {
    expect(refusal(new Error(message))).toBe(expected);
    expect(refusal(message)).toBe(expected);
  });
});

test("the tab of a pop-up window isn't listed", async () => {
  setUp([{ url: ACME }]);
  const [normal] = await chrome.tabs.query({});
  const byType: Record<string, chrome.tabs.Tab[]> = {
    normal: [normal!],
    popup: [{ ...normal!, id: 7, windowId: 8, url: BIRCH }],
  };
  // The pretend Chrome has only normal windows.
  vi.spyOn(chrome.tabs, "query").mockImplementation((async (wanted: chrome.tabs.QueryInfo) => {
    const { windowType, ...others } = wanted;
    if (Object.keys(others).length > 0) throw new Error("Only windowType is expected.");
    if (windowType === undefined) return Object.values(byType).flat();
    return byType[windowType] ?? [];
  }) as typeof chrome.tabs.query);

  expect((await liveTabs()).map((tab) => tab.url)).toEqual([ACME]);
});

const urls = () => pretend.tabs().map((tab) => tab.url);
const orders = { title: "Orders", color: "blue" };

test("a live tab says whether it's playing sound and which tab opened it", async () => {
  setUp([{ url: ACME }, { url: BIRCH, audible: true }]);
  const { tabId } = await liveTab(ACME);
  await pretend.person.link(tabId, CEDAR);

  const seen = (await liveTabs()).map(({ url, audible, opener }) => ({ url, audible, opener }));
  expect(seen).toEqual([
    { url: ACME, audible: false, opener: null },
    { url: CEDAR, audible: false, opener: tabId },
    { url: BIRCH, audible: true, opener: null },
  ]);
});

describe("unloading a tab", () => {
  test("gives its id afterwards, and leaves it where it was", async () => {
    setUp([{ url: ACME }, { url: BIRCH, title: "Birch", group: orders }]);
    const before = await liveTab(BIRCH);

    const id = await unloadTab(before.tabId);

    expect(id).not.toBe(before.tabId);
    expect(await liveTab(BIRCH)).toEqual({ ...before, tabId: id, loaded: false });
  });

  test("that is already unloaded gives the same id", async () => {
    setUp([{ url: ACME }, { url: BIRCH }]);
    const id = await unloadTab((await liveTab(BIRCH)).tabId);

    expect(id).not.toBeNull();
    expect(await unloadTab(id!)).toBe(id);
  });

  test.each<[string, (tabId: number) => number]>([
    [
      "Chrome refuses",
      (tabId) => {
        pretend.fail("tabs.discard");
        return tabId;
      },
    ],
    [
      "Chrome answers with nothing",
      (tabId) => {
        vi.spyOn(chrome.tabs, "discard").mockResolvedValue(undefined as never);
        return tabId;
      },
    ],
    [
      "a tab is being dragged",
      (tabId) => {
        pretend.drag(true);
        return tabId;
      },
    ],
    ["the tab has gone", () => 999],
  ])("gives null when %s, and changes nothing", async (_, arrange) => {
    setUp([{ url: ACME }, { url: BIRCH }]);
    const before = await liveTabs();
    const wanted = arrange(before[1]!.tabId);

    expect(await unloadTab(wanted)).toBeNull();
    expect(await liveTabs()).toEqual(before);
  });
});

describe("arranging tabs and groups", () => {
  const groupNames = async () => (await liveTabs()).map((tab) => tab.group?.title ?? null);

  test("puts tabs into a new group, then another into the same one", async () => {
    setUp([{ url: ACME }, { url: BIRCH }, { url: CEDAR }]);
    const [acme, birch, cedar] = await liveTabs();
    const look = { title: "Orders", color: "blue", collapsed: true };

    const id = await groupTabs([birch!.tabId], { ...look, windowId: birch!.windowId });
    expect(await groupTabs([cedar!.tabId], id)).toBe(id);

    const groups = (await liveTabs()).map((tab) => tab.group);
    expect(acme!.group).toBeNull();
    expect(groups).toEqual([null, { id, ...look }, { id, ...look }]);
  });

  test("changes only what is given about a group", async () => {
    setUp([{ url: ACME, group: orders }]);
    const { id } = (await liveTab(ACME)).group!;

    await setGroup(id, { collapsed: true });
    expect((await liveTab(ACME)).group).toEqual({ id, ...orders, collapsed: true });

    await setGroup(id, { title: "Invoices" });
    expect((await liveTab(ACME)).group).toEqual({
      id,
      title: "Invoices",
      color: "blue",
      collapsed: true,
    });
  });

  test("moves a tab to a place", async () => {
    setUp([{ url: ACME }, { url: BIRCH }, { url: CEDAR }]);
    await moveTab((await liveTab(CEDAR)).tabId, 0);

    expect(urls()).toEqual([CEDAR, ACME, BIRCH]);
  });

  test("moves a whole group to a place", async () => {
    setUp([{ url: ACME }, { url: BIRCH, group: orders }, { url: CEDAR, group: orders }]);
    await moveGroup((await liveTab(BIRCH)).group!.id, 0);

    expect(urls()).toEqual([BIRCH, CEDAR, ACME]);
    expect(await groupNames()).toEqual(["Orders", "Orders", null]);
  });

  test("passes Chrome's refusals on, so they can be told apart", async () => {
    setUp([{ url: ACME }, { url: BIRCH, group: orders }]);
    const { tabId, group } = await liveTab(BIRCH);
    const changes = {
      groupTabs: () => groupTabs([tabId], group!.id),

      moveTab: () => moveTab(tabId, 0),
      moveGroup: () => moveGroup(group!.id, 0),
      setGroup: () => setGroup(group!.id, { title: "Invoices" }),
    };
    pretend.drag(true);

    for (const [name, change] of Object.entries(changes)) {
      expect([name, await reasonFor(change())]).toEqual([name, "dragging"]);
    }
    pretend.drag(false);
    expect(await reasonFor(moveTab(999, 0))).toBe("gone");
  });

  test("passes on that a group can't go inside another", async () => {
    setUp([
      { url: ACME, group: { title: "Invoices" } },
      { url: BIRCH, group: { title: "Invoices" } },
      { url: CEDAR, group: orders },
    ]);
    const { id } = (await liveTab(CEDAR)).group!;

    await expect(moveGroup(id, 1)).rejects.toThrow("in the middle of another group");
    expect(urls()).toEqual([ACME, BIRCH, CEDAR]);
  });
});

describe("hearing about changes to tabs", () => {
  async function changesFrom(act: () => Promise<unknown>): Promise<TabChange[]> {
    const heard: TabChange[] = [];
    onTabChange((change) => heard.push(change));
    await act();
    await pretend.settle();
    return heard;
  }
  const grouped = () =>
    setUp([{ url: ACME }, { url: BIRCH, group: orders }, { url: CEDAR, group: orders }]);

  test("a group moved along names each of its tabs as moved", async () => {
    grouped();
    const [, birch, cedar] = await liveTabs();

    const heard = await changesFrom(() => pretend.person.moveGroup("Orders", 0));

    expect(heard).toEqual([{ moved: birch!.tabId }, { moved: cedar!.tabId }, {}]);
  });

  test("a tab moved, or put into a group, is named as moved", async () => {
    grouped();
    const { tabId } = await liveTab(ACME);

    expect(await changesFrom(() => chrome.tabs.move(tabId, { index: 2 }))).toEqual([
      { moved: tabId },
    ]);
    expect(await changesFrom(() => chrome.tabs.group({ tabIds: tabId }))).toContainEqual({
      moved: tabId,
    });
  });

  test("a tab sent to another window is named as moved", async () => {
    setUp([{ url: ACME }, { url: BIRCH }], [{ url: CEDAR }]);
    const { tabId } = await liveTab(BIRCH);
    const { windowId } = await liveTab(CEDAR);

    const heard = await changesFrom(() => chrome.tabs.move(tabId, { windowId, index: -1 }));

    expect(heard).toContainEqual({ moved: tabId });
  });

  test("sound starting is a change, but not a move", async () => {
    setUp([{ url: ACME }]);
    const { tabId } = await liveTab(ACME);

    expect(await changesFrom(() => pretend.person.sound(tabId, true))).toEqual([{}]);
  });

  test("a restored tab is named as restored", async () => {
    setUp([{ url: ACME }, { url: BIRCH }]);
    await pretend.person.close((await liveTab(BIRCH)).tabId);

    const heard = await changesFrom(() => pretend.person.reopenLast());

    expect(heard).toContainEqual({ restored: (await liveTab(BIRCH)).tabId });
  });
});

describe("a timer wanted soon", () => {
  let fired: string[];
  const listen = () => onTimer((name) => fired.push(name));
  beforeEach(() => {
    fired = [];
  });

  test("runs in a second, and again at 30 seconds", async () => {
    setUp([{ url: ACME }]);
    listen();
    soon("sweep");

    await pretend.tick(999);
    expect(fired).toEqual([]);
    await pretend.tick(1);
    expect(fired).toEqual(["sweep"]);
    await pretend.tick(28_999);
    expect(fired).toEqual(["sweep"]);
    await pretend.tick(1);
    expect(fired).toEqual(["sweep", "sweep"]);
  });

  test("still runs at 30 seconds when Chrome stops the background code first", async () => {
    setUp([{ url: ACME }]);
    await pretend.start(() => {
      listen();
      soon("sweep");
    });
    pretend.stop();
    await pretend.start(listen);

    await pretend.tick(29_999);
    expect(fired).toEqual([]);
    await pretend.tick(1);
    expect(fired).toEqual(["sweep"]);
  });
});

describe("opening the rules page", () => {
  const rules = () => chrome.runtime.getURL("rules.html");
  const front = () => pretend.tabs().find((tab) => tab.active)?.url;

  test.each([
    ["", undefined, ""],
    [" at a rule", "rule=orders", "#rule=orders"],
  ])("makes a tab%s after the current one", async (_, at, fragment) => {
    setUp([{ url: ACME }, { url: BIRCH }]);

    await openRules(at);

    expect(urls()).toEqual([ACME, `${rules()}${fragment}`, BIRCH]);
    expect(front()).toBe(`${rules()}${fragment}`);
  });

  test("goes to the one that is open, and changes its address only when asked", async () => {
    setUp([{ url: ACME }]);
    await pretend.person.open(rules(), { active: false });

    await openRules("tab=7");
    expect(urls()).toEqual([ACME, `${rules()}#tab=7`]);
    expect(front()).toBe(`${rules()}#tab=7`);

    await goToTab((await liveTab(ACME)).tabId);
    await openRules();
    expect(urls()).toEqual([ACME, `${rules()}#tab=7`]);
    expect(front()).toBe(`${rules()}#tab=7`);
  });
});

describe("the toolbar button", () => {
  test("is marked with a lime dot on dark, until the mark is taken off", async () => {
    setUp([{ url: ACME }]);

    await markToolbar(true);
    expect(await chrome.action.getBadgeText({})).toBe("•");
    expect(await chrome.action.getBadgeBackgroundColor({})).toEqual([12, 10, 8, 255]);
    expect(await chrome.action.getBadgeTextColor({})).toEqual([228, 242, 34, 255]);

    await markToolbar(false);
    expect(await chrome.action.getBadgeText({})).toBe("");
  });

  test("has the wished view ready before the popup opens, and gives it once", async () => {
    setUp([{ url: ACME }]);
    let atOpening: unknown;
    vi.spyOn(chrome.action, "openPopup").mockImplementation(async () => {
      atOpening = await chrome.storage.session.get();
    });

    await openPopup("snooze");

    expect(atOpening).toEqual({ popupView: "snooze" });
    expect(await popupView()).toBe("snooze");
    expect(await popupView()).toBeNull();
  });

  test("forgets an earlier wish when opened without one", async () => {
    setUp([{ url: ACME }]);
    await openPopup("snooze");
    await openPopup();

    expect(await popupView()).toBeNull();
  });

  test("keeps no wish when Chrome won't open the popup", async () => {
    setUp([{ url: ACME }]);
    pretend.fail("action.openPopup", "There is no active window.");

    await expect(openPopup("snooze")).rejects.toThrow("There is no active window.");
    expect(await popupView()).toBeNull();
  });

  test("the snooze shortcut is heard, and no other", async () => {
    setUp([{ url: ACME }]);
    let heard = 0;
    onSnoozeKey(() => heard++);

    await pretend.person.command("other");
    expect(heard).toBe(0);
    await pretend.person.command("snooze");
    expect(heard).toBe(1);
  });
});

describe("opening a tab", () => {
  const shown = () => pretend.tabs().map(({ tabId, url, active }) => ({ tabId, url, active }));

  test("in a profile with no window opens one, without taking the focus", async () => {
    setUp([{ url: ACME }]);
    await pretend.person.close((await liveTab(ACME)).tabId);
    const create = vi.spyOn(chrome.windows, "create");
    const tabId = await openTab({ url: BIRCH });
    await pretend.settle();

    expect(shown()).toEqual([{ tabId, url: BIRCH, active: true }]);
    expect(create).toHaveBeenCalledWith({ url: BIRCH, focused: false });
  });

  test("in front uses the window used last, and brings it forward", async () => {
    setUp([{ url: ACME }], [{ url: BIRCH }]);
    const other = await liveTab(BIRCH);
    await pretend.person.go(other.tabId);
    const update = vi.spyOn(chrome.windows, "update");
    const tabId = await openInFront(CEDAR);
    await pretend.settle();

    expect(await liveTab(CEDAR)).toMatchObject({ tabId, windowId: other.windowId, active: true });
    expect(update).toHaveBeenCalledWith(other.windowId, { focused: true });
  });

  test("in front opens a focused window when there is none", async () => {
    setUp([{ url: ACME }]);
    await pretend.person.close((await liveTab(ACME)).tabId);
    const create = vi.spyOn(chrome.windows, "create");
    const tabId = await openInFront(BIRCH);
    await pretend.settle();

    expect(shown()).toEqual([{ tabId, url: BIRCH, active: true }]);
    expect(create).toHaveBeenCalledWith({ url: BIRCH, focused: true });
  });
});
