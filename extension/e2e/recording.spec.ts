import type { Page } from "@playwright/test";
import { expect, type Installed, loaded, stopBackground, test } from "./extension.ts";

const page = (name: string) => `data:text/html,<title>${name}</title>`;
const [ACME, BIRCH, MAIL] = [page("Acme"), page("Birch"), page("Mail")];

type Row = { url: string; state: string; tabId?: number; lastUsed: number; why?: { kind: string } };

/** The saved records of the made-up pages. Layby's own page and Chrome's new tabs are left out. */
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
  (await records(panel))
    .map(({ url, state, why }) => [url, why ? `${state}: ${why.kind}` : state])
    .sort(([a], [b]) => a!.localeCompare(b!));

const openPages = (panel: Page) =>
  panel.evaluate(async () => {
    const tabs = await chrome.tabs.query({});
    return tabs
      .map((tab) => tab.url ?? "")
      .filter((url) => url.startsWith("data:"))
      .sort();
  });

const everyOne = [
  [ACME, "open"],
  [BIRCH, "open"],
  [MAIL, "open"],
];

async function openThree(installed: Installed): Promise<Page> {
  const panel = await installed.panel();
  for (const [url, pinned] of [
    [ACME, false],
    [BIRCH, false],
    [MAIL, true],
  ] as const) {
    await panel.evaluate((tab) => chrome.tabs.create({ ...tab, active: false }), { url, pinned });
  }
  await expect.poll(() => listed(panel)).toEqual(everyOne);
  await loaded(panel);
  return panel;
}

test(
  "quitting and restoring lists nothing, and keeps when each tab was last used",
  { tag: "@smoke" },
  async ({ installed }) => {
    const before = await openThree(installed);
    const lastUsed = async (panel: Page) =>
      Object.fromEntries((await records(panel)).map((tab) => [tab.url, tab.lastUsed]));
    const used = await lastUsed(before);
    const ids = (await records(before)).map((tab) => tab.tabId);

    await installed.quit("normal");
    await installed.start({ restore: true });
    const after = await installed.panel();

    // The records also look right before the first comparison, so wait for the new ids.
    await expect
      .poll(async () => (await records(after)).filter((tab) => ids.includes(tab.tabId)))
      .toEqual([]);
    expect(await listed(after)).toEqual(everyOne);
    expect(await openPages(after)).toEqual([ACME, BIRCH, MAIL]);
    expect(await lastUsed(after)).toEqual(used);
  },
);

for (const { how, mail, open } of [
  { how: "normal", mail: "open", open: [MAIL] },
  { how: "kill", mail: "closed: quit", open: [] },
] as const) {
  test(`a ${how} quit without restoring lists each missing tab once`, async ({ installed }) => {
    await openThree(installed);
    await installed.quit(how);
    await installed.start({ restore: false });

    const after = await installed.panel();
    await expect
      .poll(() => listed(after))
      .toEqual([
        [ACME, "closed: quit"],
        [BIRCH, "closed: quit"],
        [MAIL, mail],
      ]);
    expect(await openPages(after)).toEqual(open);
  });
}

test("a tab closed while the background code is stopped is listed once", async ({ installed }) => {
  const panel = await openThree(installed);
  await stopBackground(panel);
  await panel.evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((each) => each.url === url);
    await chrome.tabs.remove(tab!.id!);
  }, BIRCH);

  await expect
    .poll(() => listed(panel))
    .toEqual([
      [ACME, "open"],
      [BIRCH, "closed: person"],
      [MAIL, "open"],
    ]);
  expect(await openPages(panel)).toEqual([ACME, MAIL]);
});
