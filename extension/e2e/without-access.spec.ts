import { type Page, test } from "@playwright/test";

import {
  copies,
  expect,
  hasLoaded,
  openPage,
  otherProfile,
  send,
  wait,
  withTwoProfiles,
} from "./extension";

const REPORT = "http://acme.example/report";
const PLAN = "http://cedar.example/plan";
const NOTES = "http://birch.example/notes";
const DAY = 24 * 60 * 60_000;

const hasAccess = (page: Page) =>
  page.evaluate(() => chrome.permissions.contains({ origins: ["http://*/*", "https://*/*"] }));

const ruleIds = (page: Page) =>
  page.evaluate(async () => {
    type Saved = { settings?: { shared: { rules: { id: string }[] } } };
    const { settings } = await chrome.storage.local.get<Saved>("settings");
    return settings?.shared.rules.map(({ id }) => id) ?? [];
  });

/** Makes Layby and every wait 30 days old, and this page unused for 4 days, a day past its limit. */
async function backdate(page: Page, url: string): Promise<void> {
  await page.evaluate(
    async ({ address, day }) => {
      const longAgo = Date.now() - 30 * day;
      const { settings } = await chrome.storage.local.get<{ settings: object }>("settings");
      const watch = { awakeSince: longAgo, editedAt: longAgo, dueAt: null };
      await chrome.storage.local.set({ settings: { ...settings, installedAt: longAgo }, watch });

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
          if (tab.url === address) tabs.put({ ...tab, lastUsed: Date.now() - 4 * day });
        }
      });
      await new Promise<void>((resolve, reject) => {
        saving.addEventListener("complete", () => resolve());
        saving.addEventListener("abort", () => reject(saving.error!));
      });
      db.close();
    },
    { address: url, day: DAY },
  );
}

test.slow();

test("without website access, sharing, link rules, Move and closing still work", async () => {
  await withTwoProfiles({ hasAccess: false }, async ({ context, first, second, openFromApp }) => {
    expect(await hasAccess(first)).toBe(false);
    expect(await hasAccess(second)).toBe(false);

    const other = await otherProfile(first, true);
    const rule = {
      id: "acme",
      when: "link",
      any: false,
      conditions: [{ look: "site", value: "acme.example" }],
      then: { profile: other.id },
    };
    await send(first, { do: "edit", edit: { type: "save-rule", rule } });
    await wait.poll(() => ruleIds(second)).toEqual(["acme"]);

    await send(first, { do: "links", on: true });
    openFromApp(REPORT);
    await wait.poll(() => copies(second, REPORT)).toBe(1);
    await wait.poll(() => copies(first, REPORT)).toBe(0);

    const popup = await openPage(context, first, "popup.html");
    await popup.evaluate((url) => chrome.tabs.create({ url }), PLAN);
    await wait(popup.getByRole("region", { name: "Current tab" })).toContainText("Acme plan");
    await popup.getByRole("button", { name: "Move", exact: true }).press("Enter");
    const profile = popup.locator("[data-row]");
    await wait(profile).toHaveCount(1);
    await profile.press("Enter");
    await wait(popup.getByRole("status")).toContainText(`Moved to ${other.name}.`);
    await wait.poll(() => copies(first, PLAN)).toBe(0);
    expect(await copies(second, PLAN)).toBe(1);

    await popup.evaluate((url) => chrome.tabs.create({ url }), NOTES);
    await wait.poll(() => hasLoaded(first, NOTES)).toBe(true);
    await popup.bringToFront();
    await wait
      .poll(() => popup.evaluate(async () => (await chrome.tabs.getCurrent())?.active))
      .toBe(true);
    // Until this is recorded, the new page is still the tab in front, which never closes.
    await popup.evaluate(() => chrome.runtime.sendMessage({ do: "look" }));
    await backdate(popup, NOTES);
    await popup.evaluate(() => chrome.alarms.create("check", { when: Date.now() }));

    const waiting = popup.getByRole("region", { name: "Ready to close" });
    const row = waiting.locator("[data-row]");
    await wait(row).toHaveCount(1);
    await wait(row).toContainText("Acme notes");
    await wait(row).toContainText("Can’t check");
    await wait.poll(() => popup.evaluate(() => chrome.action.getBadgeText({}))).toBe("1");
    expect(await copies(first, NOTES)).toBe(1);

    await waiting.getByRole("button", { name: "Close all", exact: true }).press("Enter");
    await wait.poll(() => copies(first, NOTES)).toBe(0);
  });
});
