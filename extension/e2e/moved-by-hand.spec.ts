import type { Page } from "@playwright/test";
import { expect, loaded, stopBackground, test } from "./extension.ts";

const page = (name: string) => `data:text/html,<title>${name}</title>`;
const [ACME, BIRCH, CEDAR, DOGWOOD] = [page("Acme"), page("Birch"), page("Cedar"), page("Dogwood")];

type Row = {
  url: string;
  tabId: number;
  index: number;
  movedByHand: boolean;
  group: { title: string } | null;
};

/** The saved records of the made-up pages. */
async function records(panel: Page): Promise<Row[]> {
  const rows = await panel.evaluate(async () => {
    // Opening a database that isn't there yet would create an empty one.
    if (!(await indexedDB.databases()).some(({ name }) => name === "layby")) return [];
    const answer = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.addEventListener("success", () => resolve(request.result));
        request.addEventListener("error", () => reject(request.error!));
      });
    const db = await answer(indexedDB.open("layby"));
    try {
      return (await answer(db.transaction("tabs").objectStore("tabs").getAll())) as Row[];
    } finally {
      db.close();
    }
  });
  return rows.filter(({ url }) => url.startsWith("data:"));
}

/** Each page with its place and mark, in the order of the tab bar. */
const places = async (panel: Page) =>
  (await records(panel))
    .sort((a, b) => a.index - b.index)
    .map(({ url, group, movedByHand }) => [url, group?.title ?? null, movedByHand]);

/** Opens these pages behind the panel, and waits until each has a record. */
async function openAll(panel: Page, urls: string[]): Promise<void> {
  for (const url of urls) {
    await panel.evaluate((wanted) => chrome.tabs.create({ url: wanted, active: false }), url);
  }
  await expect.poll(() => places(panel)).toEqual(urls.map((url) => [url, null, false]));
  await loaded(panel);
}

/** Puts a page at another page's place. Only the background code's moves count as Layby's. */
async function moveTo(panel: Page, url: string, target: string): Promise<void> {
  await panel.evaluate(
    async ([from, to]) => {
      const tabs = await chrome.tabs.query({});
      const { id } = tabs.find((tab) => tab.url === from)!;
      await chrome.tabs.move(id!, { index: tabs.find((tab) => tab.url === to)!.index });
    },
    [url, target] as const,
  );
}

test(
  "a tab moved by hand is marked, also while the background code is stopped",
  { tag: "@smoke" },
  async ({ panel }) => {
    await openAll(panel, [ACME, BIRCH, CEDAR]);
    await moveTo(panel, CEDAR, ACME);
    await expect
      .poll(() => places(panel))
      .toEqual([
        [CEDAR, null, true],
        [ACME, null, false],
        [BIRCH, null, false],
      ]);

    await stopBackground(panel);
    await moveTo(panel, BIRCH, ACME);
    await expect
      .poll(() => places(panel))
      .toEqual([
        [CEDAR, null, true],
        [BIRCH, null, true],
        [ACME, null, false],
      ]);
  },
);

/** Groups these pages, then clears the marks that gives them, as if a rule had grouped them. */
async function groupUnmarked(panel: Page, urls: string[]): Promise<void> {
  await panel.evaluate(async (wanted) => {
    const tabs = (await chrome.tabs.query({})).filter((tab) => wanted.includes(tab.url ?? ""));
    const tabIds = tabs.map((tab) => tab.id!) as [number, ...number[]];
    const groupId = await chrome.tabs.group({ tabIds });
    await chrome.tabGroups.update(groupId, { title: "Trees" });
  }, urls);
  const grouped = async () => (await places(panel)).filter(([, group]) => group === "Trees");
  await expect.poll(grouped).toEqual(urls.map((url) => [url, "Trees", true]));
  await panel.evaluate(async () => {
    const answer = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.addEventListener("success", () => resolve(request.result));
        request.addEventListener("error", () => reject(request.error!));
      });
    const db = await answer(indexedDB.open("layby"));
    const tabs = db.transaction("tabs", "readwrite").objectStore("tabs");
    for (const tab of (await answer(tabs.getAll())) as object[]) {
      await answer(tabs.put({ ...tab, movedByHand: false }));
    }
    db.close();
  });
  expect(await grouped()).toEqual(urls.map((url) => [url, "Trees", false]));
}

test("dragging a whole group marks nothing, but moving a tab inside it does", async ({ panel }) => {
  await openAll(panel, [ACME, BIRCH, CEDAR, DOGWOOD]);
  await groupUnmarked(panel, [ACME, BIRCH, CEDAR]);
  await panel.evaluate(async () => {
    const [group] = await chrome.tabGroups.query({ title: "Trees" });
    await chrome.tabGroups.move(group!.id, { index: -1 });
  });
  await expect
    .poll(() => places(panel))
    .toEqual([
      [DOGWOOD, null, false],
      [ACME, "Trees", false],
      [BIRCH, "Trees", false],
      [CEDAR, "Trees", false],
    ]);

  await moveTo(panel, CEDAR, ACME);
  await expect
    .poll(() => places(panel))
    .toEqual([
      [DOGWOOD, null, false],
      [CEDAR, "Trees", true],
      [ACME, "Trees", false],
      [BIRCH, "Trees", false],
    ]);
});

test("restoring a group after a restart marks none of its tabs", async ({ installed }) => {
  const before = await installed.panel();
  await openAll(before, [ACME, BIRCH, CEDAR]);
  await groupUnmarked(before, [ACME, BIRCH]);
  const ids = (await records(before)).map((tab) => tab.tabId);

  await installed.quit("normal");
  await installed.start({ restore: true });
  const after = await installed.panel();
  // The records also look right before the first comparison, so wait for the new ids.
  await expect
    .poll(async () => (await records(after)).filter((tab) => ids.includes(tab.tabId)))
    .toEqual([]);
  await loaded(after);
  expect(await places(after)).toEqual([
    [ACME, "Trees", false],
    [BIRCH, "Trees", false],
    [CEDAR, null, false],
  ]);
});
