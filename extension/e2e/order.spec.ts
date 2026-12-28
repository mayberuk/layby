import type { Page } from "@playwright/test";
import { expect, loaded, test } from "./extension.ts";

const page = (name: string) => `data:text/html,<title>${name}</title>`;

type Answer = { ok: boolean; undo: string | null };
type Then = { group?: string; place?: "start" | "end" };

const ask = (panel: Page, message: object): Promise<Answer> =>
  panel.evaluate((sent) => chrome.runtime.sendMessage(sent), message);

/** A rule for pages with this in their title. A group it names is made, with that name. */
const rule = (title: string, then: Then) => ({
  type: "save-rule",
  rule: { id: title, any: false, conditions: [{ look: "title", value: title }], then },
  group: then.group && { id: then.group, name: then.group, color: "blue" },
});

async function edit(panel: Page, ...edits: object[]): Promise<string> {
  const answer = await ask(panel, { do: "edit", edit: { type: "batch", edits } });
  expect(answer).toEqual({ ok: true, undo: expect.any(String) });
  return answer.undo!;
}

const setOrder = (panel: Page, ...order: string[]) => edit(panel, { type: "order", order });

/** The order as the Rules page reads it. */
const savedOrder = (panel: Page) =>
  panel.evaluate(async () => {
    const { settings } = await chrome.storage.local.get<{
      settings: { shared: { order: string[] } };
    }>("settings");
    return settings.shared.order;
  });

/** The made-up pages of each window with their groups, as Chrome has them. */
const bars = (panel: Page) =>
  panel.evaluate(async () => {
    const titles = new Map((await chrome.tabGroups.query({})).map(({ id, title }) => [id, title]));
    const tabs = (await chrome.tabs.query({})).filter(({ url }) => url?.startsWith("data:"));
    const windows = Map.groupBy(tabs, (tab) => tab.windowId);
    return [...windows.values()].map((each) =>
      each.map(({ title, groupId }) =>
        groupId === -1 ? title : `${titles.get(groupId)}: ${title}`,
      ),
    );
  });

/** Opens these pages behind the panel, and waits until they have loaded. */
async function openAll(panel: Page, names: string[]): Promise<void> {
  for (const name of names) {
    await panel.evaluate((url) => chrome.tabs.create({ url, active: false }), page(name));
  }
  await loaded(panel);
}

/** Two rounds more must move nothing. Each look is answered before its own round begins. */
async function expectAtRest(panel: Page): Promise<void> {
  await panel.evaluate(() => {
    document.title = "0";
    const count = () => (document.title = String(Number(document.title) + 1));
    chrome.tabs.onMoved.addListener(count);
    chrome.tabGroups.onMoved.addListener(count);
  });
  for (let looks = 0; looks < 3; looks++) await ask(panel, { do: "look" });
  await expect(panel).toHaveTitle("0");
}

test(
  "an order edit moves the groups in Chrome, and undoing it moves them back",
  { tag: "@smoke" },
  async ({ panel }) => {
    await openAll(panel, ["Cedar", "Birch 1", "Acme", "Birch 2"]);
    await edit(panel, rule("Acme", { group: "Work" }), rule("Birch", { group: "Trees" }));
    const usual = [["Work: Acme", "Trees: Birch 1", "Trees: Birch 2", "Cedar"]];
    await expect.poll(() => bars(panel)).toEqual(usual);

    const undo = await setOrder(panel, "other", "Trees", "Work", "dormant");
    await expect
      .poll(() => bars(panel))
      .toEqual([["Cedar", "Trees: Birch 1", "Trees: Birch 2", "Work: Acme"]]);
    await expectAtRest(panel);

    expect(await ask(panel, { do: "undo", id: undo })).toEqual({ ok: true, undo: null });
    await expect.poll(() => bars(panel)).toEqual(usual);
    expect(await savedOrder(panel)).toEqual(["Work", "Trees", "other", "dormant"]);
  },
);

test("a group moved by the person changes the saved order, and every window follows", async ({
  panel,
}) => {
  await openAll(panel, ["Acme 1", "Birch 1", "Cedar 1"]);
  await panel.evaluate(async (url) => {
    await chrome.windows.create({ url, focused: false });
  }, ["Birch 2", "Acme 2"].map(page));
  await loaded(panel);
  await edit(panel, rule("Acme", { group: "Work" }), rule("Birch", { group: "Trees" }));
  await expect
    .poll(() => bars(panel))
    .toEqual([
      ["Work: Acme 1", "Trees: Birch 1", "Cedar 1"],
      ["Work: Acme 2", "Trees: Birch 2"],
    ]);
  await expectAtRest(panel);

  // Only the background code's own moves count as Layby's.
  await panel.evaluate(async () => {
    const { id: windowId } = await chrome.windows.getCurrent();
    const [group] = await chrome.tabGroups.query({ title: "Work", windowId });
    await chrome.tabGroups.move(group!.id, { index: -1 });
  });
  await expect.poll(() => savedOrder(panel)).toEqual(["Trees", "other", "Work", "dormant"]);
  await expect
    .poll(() => bars(panel))
    .toEqual([
      ["Trees: Birch 1", "Cedar 1", "Work: Acme 1"],
      ["Trees: Birch 2", "Work: Acme 2"],
    ]);
  await expectAtRest(panel);
});

test("a rule places tabs at the start and end of their group, or of the window", async ({
  panel,
}) => {
  await openAll(panel, ["Last Acme", "Acme", "First Acme", "Last Cedar", "Cedar", "First Cedar"]);
  await edit(
    panel,
    rule("Acme", { group: "Work" }),
    rule("First", { place: "start" }),
    rule("Last", { place: "end" }),
  );
  await expect
    .poll(() => bars(panel))
    .toEqual([
      ["First Cedar", "Work: First Acme", "Work: Acme", "Work: Last Acme", "Cedar", "Last Cedar"],
    ]);
  await expectAtRest(panel);
});
