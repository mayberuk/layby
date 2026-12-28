import type { Page } from "@playwright/test";
import { expect, loaded, test } from "./extension.ts";

const HOUR = 60 * 60_000;

const page = (name: string) => `data:text/html,<title>${name}</title>`;

/** The made-up pages in the panel's window, with their group, from left to right. */
const bar = (panel: Page) =>
  panel.evaluate(async () => {
    const titles = new Map((await chrome.tabGroups.query({})).map(({ id, title }) => [id, title]));
    const tabs = await chrome.tabs.query({ currentWindow: true });
    return tabs
      .filter(({ url }) => url?.startsWith("data:"))
      .map(({ title, groupId }) => (groupId === -1 ? title : `${titles.get(groupId)}: ${title}`));
  });

const groups = (panel: Page) =>
  panel.evaluate(async () =>
    (await chrome.tabGroups.query({})).map(({ title, color, collapsed }) => ({
      title,
      color,
      collapsed,
    })),
  );

/** Opens these pages behind the panel, and makes them unused for 13 hours. */
async function openUnused(panel: Page, names: string[]): Promise<void> {
  const urls = names.map(page);
  for (const url of urls) {
    await panel.evaluate((wanted) => chrome.tabs.create({ url: wanted, active: false }), url);
  }
  await loaded(panel);
  await panel.evaluate(() => chrome.runtime.sendMessage({ do: "look" }));
  await panel.evaluate(
    async ({ pages, lastUsed }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("layby");
        request.addEventListener("success", () => resolve(request.result));
        request.addEventListener("error", () => reject(request.error!));
      });
      const saving = db.transaction("tabs", "readwrite");
      const tabs = saving.objectStore("tabs");
      const reading = tabs.getAll();
      reading.addEventListener("success", () => {
        for (const tab of reading.result as { url: string }[]) {
          if (pages.includes(tab.url)) tabs.put({ ...tab, lastUsed });
        }
      });
      await new Promise<void>((resolve, reject) => {
        saving.addEventListener("complete", () => resolve());
        saving.addEventListener("abort", () => reject(saving.error!));
      });
      db.close();
      await chrome.alarms.create("check", { when: Date.now() });
    },
    { pages: urls, lastUsed: Date.now() - 13 * HOUR },
  );
}

/** Waits for the rounds that earlier events started. Each look is answered before its own begins. */
async function look(panel: Page): Promise<void> {
  for (let looks = 0; looks < 3; looks++) {
    await panel.evaluate(() => chrome.runtime.sendMessage({ do: "look" }));
  }
}

const goTo = (panel: Page, title: string) =>
  panel.evaluate(async (wanted) => {
    const [tab] = await chrome.tabs.query({ title: wanted });
    await chrome.tabs.update(tab!.id!, { active: true });
  }, title);

test(
  "unused tabs wait in one closed grey group, and only going to one wakes it",
  { tag: "@smoke" },
  async ({ panel }) => {
    await openUnused(panel, ["Acme", "Birch", "Cedar"]);
    const all = ["Dormant 3: Acme", "Dormant 3: Birch", "Dormant 3: Cedar"];
    await expect.poll(() => bar(panel)).toEqual(all);
    await expect
      .poll(() => groups(panel))
      .toEqual([{ title: "Dormant 3", color: "grey", collapsed: true }]);

    await panel.evaluate(async () => {
      const [group] = await chrome.tabGroups.query({ color: "grey" });
      await chrome.tabGroups.update(group!.id, { collapsed: false });
    });
    await look(panel);
    expect(await bar(panel)).toEqual(all);
    expect(await groups(panel)).toEqual([{ title: "Dormant 3", color: "grey", collapsed: false }]);

    await goTo(panel, "Birch");
    await expect.poll(() => bar(panel)).toEqual(["Birch", "Dormant 2: Acme", "Dormant 2: Cedar"]);
    await expect
      .poll(() => groups(panel))
      .toEqual([{ title: "Dormant 2", color: "grey", collapsed: true }]);
  },
);

test("a tab the person put in the group stays there when they go to it", async ({ panel }) => {
  await openUnused(panel, ["Acme"]);
  await expect.poll(() => bar(panel)).toEqual(["Dormant 1: Acme"]);
  await panel.evaluate(async (url) => {
    const tab = await chrome.tabs.create({ url, active: false });
    const [group] = await chrome.tabGroups.query({ color: "grey" });
    await chrome.tabs.group({ tabIds: tab.id!, groupId: group!.id });
  }, page("Birch"));
  const both = ["Dormant 2: Acme", "Dormant 2: Birch"];
  // Which end of the group a tab joins is up to Chrome.
  await expect.poll(async () => new Set(await bar(panel))).toEqual(new Set(both));

  await goTo(panel, "Birch");
  await look(panel);
  expect(new Set(await bar(panel))).toEqual(new Set(both));
  await goTo(panel, "Acme");
  await expect.poll(() => bar(panel)).toEqual(["Acme", "Dormant 1: Birch"]);
});

test("the person's own group of that name is told from Layby's, also after a restart", async ({
  installed,
}) => {
  const before = await installed.panel();
  await before.evaluate(async (url) => {
    const tab = await chrome.tabs.create({ url, active: false });
    const groupId = await chrome.tabs.group({ tabIds: tab.id! });
    await chrome.tabGroups.update(groupId, { title: "Dormant", color: "grey" });
  }, page("Elm"));
  await openUnused(before, ["Acme", "Birch"]);
  await expect
    .poll(() => bar(before))
    .toEqual(["Dormant: Elm", "Dormant 2: Acme", "Dormant 2: Birch"]);

  await installed.quit("normal");
  await installed.start({ restore: true });
  const after = await installed.panel();
  await loaded(after);
  await look(after);
  await goTo(after, "Acme");
  const woken = new Set(["Acme", "Dormant 1: Birch", "Dormant: Elm"]);
  await expect.poll(async () => new Set(await bar(after))).toEqual(woken);
  await goTo(after, "Elm");
  await look(after);
  expect(new Set(await bar(after))).toEqual(woken);
});
