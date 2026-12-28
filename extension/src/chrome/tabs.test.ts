import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { type PretendChrome, type PretendTab, pretendChrome } from "../testing/pretend-chrome";
import {
  goToTab,
  liveTabs,
  openTab,
  type Place,
  placeTab,
  refusal,
  type Refusal,
  removeTab,
  setPinned,
} from "./tabs";

const ACME = "https://acme.example/";
const BIRCH = "https://birch.example/";
const CEDAR = "https://cedar.example/";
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

describe("why Chrome refused", () => {
  const reasonFor = (call: Promise<unknown>) => call.then(() => "no refusal", refusal);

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
    ["No group with id: 7.", "failed"],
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
