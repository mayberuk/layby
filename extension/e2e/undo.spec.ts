import type { Page } from "@playwright/test";
import { expect, test } from "./extension.ts";

const page = (name: string) => `data:text/html,<title>${name}</title>`;
const [ACME, BIRCH, CEDAR, MAIL] = [page("Acme"), page("Birch"), page("Cedar"), page("Mail")];

type Row = { key: string; url: string; state: string; closedAt?: number };
type Answer = { ok: boolean; undo: string | null };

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

const listed = async (panel: Page) =>
  Object.fromEntries((await records(panel)).map(({ url, state }) => [url, state]));

const closed = async (panel: Page) =>
  (await records(panel))
    .filter(({ state }) => state === "closed")
    .sort((a, b) => b.closedAt! - a.closedAt!);

const strip = (panel: Page) =>
  panel.evaluate(async () =>
    (await chrome.tabs.query({ currentWindow: true })).map(
      ({ id, url, index, pinned, groupId, active }) => ({
        id,
        url,
        index,
        pinned,
        groupId,
        active,
      }),
    ),
  );

const ask = (panel: Page, message: object): Promise<Answer> =>
  panel.evaluate((sent) => chrome.runtime.sendMessage(sent), message);

async function keyOf(panel: Page, url: string): Promise<string> {
  const found = (await records(panel)).find((tab) => tab.url === url);
  if (!found) throw new Error(`No record for ${url}.`);
  return found.key;
}

/** Opens these pages behind the panel, and waits until each has a record. */
async function openAll(panel: Page, urls: string[]): Promise<void> {
  for (const url of urls) {
    await panel.evaluate((wanted) => chrome.tabs.create({ url: wanted, active: false }), url);
  }
  await expect
    .poll(() => listed(panel))
    .toEqual(Object.fromEntries(urls.map((url) => [url, "open"])));
  // A record can come before Chrome gives the tab its address.
  await expect.poll(async () => (await strip(panel)).filter((tab) => !tab.url)).toEqual([]);
}

async function closeByHand(panel: Page, url: string): Promise<void> {
  await panel.evaluate(async (wanted) => {
    const tab = (await chrome.tabs.query({})).find((each) => each.url === wanted);
    await chrome.tabs.remove(tab!.id!);
  }, url);
  await expect.poll(async () => (await listed(panel))[url]).toBe("closed");
}

test(
  "undoing a pin puts the tab back in the middle of its group",
  { tag: "@smoke" },
  async ({ panel }) => {
    await openAll(panel, [ACME, BIRCH, CEDAR, MAIL]);
    await panel.evaluate(
      async (urls) => {
        const tabs = (await chrome.tabs.query({})).filter((tab) => urls.includes(tab.url ?? ""));
        const tabIds = tabs.map((tab) => tab.id!) as [number, ...number[]];
        const groupId = await chrome.tabs.group({ tabIds });
        await chrome.tabGroups.update(groupId, { title: "Trees" });
      },
      [ACME, BIRCH, CEDAR],
    );
    const before = await strip(panel);
    const grouped = before.filter((tab) => tab.groupId !== -1);
    expect(grouped.map((tab) => tab.url)).toEqual([ACME, BIRCH, CEDAR]);

    const key = await keyOf(panel, BIRCH);
    const pinned = await ask(panel, { do: "pin", key, pinned: true });
    expect(pinned.ok).toBe(true);
    expect((await strip(panel))[0]).toMatchObject({ url: BIRCH, pinned: true, groupId: -1 });

    expect(await ask(panel, { do: "undo", id: pinned.undo })).toEqual({ ok: true, undo: null });
    expect(await strip(panel)).toEqual(before);
  },
);

test("undoing a reopen closes the tab and lists it as it was", async ({ panel }) => {
  await openAll(panel, [ACME, BIRCH, CEDAR]);
  await panel.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((each) => each.url === url);
    const groupId = await chrome.tabs.group({ tabIds: tab!.id! });
    await chrome.tabGroups.update(groupId, { title: "Trees" });
  }, ACME);
  await expect.poll(async () => JSON.stringify(await records(panel))).toContain("Trees");
  await closeByHand(panel, ACME);
  await closeByHand(panel, BIRCH);
  const [before, tabs] = [await closed(panel), await strip(panel)];
  expect(before.map((tab) => tab.url)).toEqual([BIRCH, ACME]);

  const windowId = await panel.evaluate(async () => (await chrome.windows.getCurrent()).id);
  const key = await keyOf(panel, ACME);
  const reopened = await ask(panel, { do: "reopen", key, windowId });
  expect(reopened.ok).toBe(true);
  expect(await listed(panel)).toEqual({ [ACME]: "open", [BIRCH]: "closed", [CEDAR]: "open" });
  await expect.poll(async () => (await strip(panel)).at(-1)?.url).toBe(ACME);
  const [last, ...others] = (await strip(panel)).reverse();
  expect(last).toMatchObject({ active: false, pinned: false, groupId: -1 });
  expect(others.reverse()).toEqual(tabs);

  expect(await ask(panel, { do: "undo", id: reopened.undo })).toEqual({ ok: true, undo: null });
  await expect.poll(() => closed(panel)).toEqual(before);
  expect(await strip(panel)).toEqual(tabs);
});

test("undoing Clear all lists every tab again", async ({ panel }) => {
  await openAll(panel, [ACME, BIRCH, CEDAR]);
  await closeByHand(panel, BIRCH);
  await closeByHand(panel, ACME);
  const before = await closed(panel);
  expect(before.map((tab) => tab.url)).toEqual([ACME, BIRCH]);

  const cleared = await ask(panel, { do: "clear" });
  expect(cleared.ok).toBe(true);
  expect(await listed(panel)).toEqual({ [CEDAR]: "open" });

  expect(await ask(panel, { do: "undo", id: cleared.undo })).toEqual({ ok: true, undo: null });
  expect(await closed(panel)).toEqual(before);
});
