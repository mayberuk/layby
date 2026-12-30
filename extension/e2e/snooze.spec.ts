import type { Page } from "@playwright/test";
import { expect, loaded, test } from "./extension.ts";

const page = (name: string) => `data:text/html,<title>${name}</title>`;
const [ACME, BIRCH, CEDAR] = [page("Acme"), page("Birch"), page("Cedar")];
const HOUR = 60 * 60_000;

type Row = { key: string; url: string; state: string; until?: number };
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

/** The made-up pages of every window, in order, and whether each is in front. */
const openPages = (panel: Page) =>
  panel.evaluate(async () =>
    (await chrome.tabs.query({}))
      .filter(({ url }) => url?.startsWith("data:"))
      .map(({ url, active }) => ({ url, active })),
  );

const badge = (panel: Page) => panel.evaluate(() => chrome.action.getBadgeText({}));

/** Opens these pages behind the panel, and waits until each has a record. */
async function openAll(panel: Page, urls: string[]): Promise<void> {
  for (const url of urls) {
    await panel.evaluate((wanted) => chrome.tabs.create({ url: wanted, active: false }), url);
  }
  await expect
    .poll(() => listed(panel))
    .toEqual(Object.fromEntries(urls.map((url) => [url, "open"])));
  await loaded(panel);
}

async function snooze(panel: Page, url: string): Promise<void> {
  const { key } = (await records(panel)).find((tab) => tab.url === url)!;
  const answer = await panel.evaluate(
    (message) => chrome.runtime.sendMessage<object, Answer>(message),
    { do: "snooze", key, until: Date.now() + HOUR },
  );
  expect(answer).toEqual({ ok: true, undo: expect.any(String) });
}

/** Changes the saved time of the one snoozed tab to now. */
async function endSnooze(panel: Page): Promise<void> {
  await panel.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("layby");
      request.addEventListener("success", () => resolve(request.result));
      request.addEventListener("error", () => reject(request.error!));
    });
    const saving = db.transaction("tabs", "readwrite");
    const tabs = saving.objectStore("tabs");
    const reading = tabs.getAll();
    reading.addEventListener("success", () => {
      const tab = (reading.result as Row[]).find(({ state }) => state === "snoozed");
      tabs.put({ ...tab, until: Date.now() });
    });
    await new Promise<void>((resolve, reject) => {
      saving.addEventListener("complete", () => resolve());
      saving.addEventListener("abort", () => reject(saving.error!));
    });
    db.close();
  });
}

test(
  "a snoozed tab leaves, and comes back behind the current one with the icon marked",
  { tag: "@smoke" },
  async ({ panel }) => {
    await openAll(panel, [ACME, BIRCH, CEDAR]);
    await snooze(panel, BIRCH);
    expect(await listed(panel)).toEqual({ [ACME]: "open", [BIRCH]: "snoozed", [CEDAR]: "open" });
    expect(await openPages(panel)).toEqual([
      { url: ACME, active: false },
      { url: CEDAR, active: false },
    ]);
    expect(await badge(panel)).toBe("");

    await endSnooze(panel);
    await panel.evaluate(() => chrome.alarms.create("snooze", { when: Date.now() }));
    await expect.poll(() => badge(panel)).toBe("•");
    await loaded(panel);
    expect(await openPages(panel)).toEqual([
      { url: ACME, active: false },
      { url: CEDAR, active: false },
      { url: BIRCH, active: false },
    ]);
    expect(await panel.evaluate(async () => (await chrome.tabs.getCurrent())?.active)).toBe(true);
    expect(await listed(panel)).toEqual({ [ACME]: "open", [BIRCH]: "open", [CEDAR]: "open" });
  },
);

test("a tab whose snooze ended while Chrome was closed comes back when it starts", async ({
  installed,
}) => {
  const before = await installed.panel();
  await openAll(before, [ACME, BIRCH]);
  await snooze(before, BIRCH);
  // Answered after the round the snooze started. Still running, that round would see the new time
  // and bring the tab back before Chrome quits.
  await before.evaluate(() => chrome.runtime.sendMessage({ do: "seen" }));
  await endSnooze(before);
  await installed.quit("normal");
  await installed.start({ restore: true });

  const after = await installed.panel();
  await expect.poll(() => badge(after)).toBe("•");
  await expect.poll(() => listed(after)).toEqual({ [ACME]: "open", [BIRCH]: "open" });
  await loaded(after);
  expect(await openPages(after)).toEqual([
    { url: ACME, active: false },
    { url: BIRCH, active: false },
  ]);
});

test("a tab that comes back is put in the group its rule gives", async ({ panel }) => {
  await openAll(panel, [ACME, BIRCH]);
  await snooze(panel, BIRCH);
  const conditions = [{ look: "title", value: "Birch" }];
  const edit = {
    type: "save-rule",
    rule: { id: "birch", any: false, conditions, then: { group: "trees" } },
    group: { id: "trees", name: "Trees", color: "green" },
  };
  const answer = await panel.evaluate(
    (message) => chrome.runtime.sendMessage<object, Answer>(message),
    { do: "edit", edit },
  );
  expect(answer.ok).toBe(true);

  await endSnooze(panel);
  await panel.evaluate(() => chrome.alarms.create("snooze", { when: Date.now() }));
  const grouped = () =>
    panel.evaluate(async () => {
      const [group] = await chrome.tabGroups.query({ title: "Trees" });
      const tabs = group ? await chrome.tabs.query({ groupId: group.id }) : [];
      return tabs.map(({ url, active }) => ({ url, active }));
    });
  await expect.poll(grouped).toEqual([{ url: BIRCH, active: false }]);
  expect(await badge(panel)).toBe("•");
});
