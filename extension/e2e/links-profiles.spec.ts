import { expect, test as base } from "@playwright/test";

import {
  copies,
  hasLoaded,
  notJustStarted,
  openPage,
  otherProfile,
  send,
  type TwoProfiles,
  wait,
  withTwoProfiles,
} from "./extension";

const REPORT = "http://acme.example/report";
const INVOICES = "http://acme.example/invoices";
const NOTES = "http://birch.example/notes";

/** Links are on in the first profile, and a rule opens those to acme.example in the second. */
const test = base.extend<{ profiles: TwoProfiles }>({
  profiles: async ({}, use) => {
    await withTwoProfiles({ hasAccess: false }, async (profiles) => {
      const { first } = profiles;
      const rule = {
        id: "acme",
        when: "link",
        any: false,
        conditions: [{ look: "site", value: "acme.example" }],
        then: { profile: (await otherProfile(first, true)).id },
      };
      await send(first, { do: "edit", edit: { type: "save-rule", rule } });
      await first.getByRole("button", { name: /^Links/ }).press("Enter");
      const linking = first.getByRole("switch", { name: "Open each link in the right profile" });
      await linking.press("Enter");
      await first.getByRole("button", { name: "Turn on without the card" }).press("Enter");
      await wait(linking).toBeChecked();
      await use(profiles);
    });
  },
});

test.slow();

test(
  "a link from another app opens once in the profile its rule names, and closes here",
  { tag: "@smoke" },
  async ({ profiles: { first, second, openFromApp } }) => {
    openFromApp(REPORT);

    await wait.poll(() => copies(second, REPORT)).toBe(1);
    await wait.poll(() => copies(first, REPORT)).toBe(0);
    expect(await copies(second, REPORT)).toBe(1);
  },
);

test("a link opens in the profile its rule names when that one has no window", async ({
  profiles: { first, closeSecond, secondStarts, openFromApp },
}) => {
  await closeSecond();

  const second = await secondStarts(() => openFromApp(REPORT));

  await wait.poll(() => copies(first, REPORT)).toBe(0);
  expect(await copies(second, REPORT)).toBe(1);
});

test("with links turned off, a link stays where it landed", async ({
  profiles: { first, second, openFromApp },
}) => {
  await send(first, { do: "links", on: false });
  openFromApp(REPORT);
  // Until the page has started, turning links on would count it as a link that arrived with them on.
  await wait.poll(() => hasLoaded(first, REPORT)).toBe(true);

  // Once a later link has gone, the earlier one would have too.
  await send(first, { do: "links", on: true });
  openFromApp(INVOICES);
  await wait.poll(() => copies(second, INVOICES)).toBe(1);
  await wait.poll(() => copies(first, INVOICES)).toBe(0);

  expect(await copies(first, REPORT)).toBe(1);
  expect(await copies(second, REPORT)).toBe(0);
});

test("without website access, a link with no rule marks the icon and is asked about in the popup", async ({
  profiles: { context, first, second, openFromApp },
}) => {
  const { name } = await otherProfile(first, true);
  await notJustStarted(first);
  const popup = await openPage(context, first, "popup.html");
  openFromApp(NOTES);

  const badges = () =>
    popup.evaluate(async (url) => {
      const tabs = await chrome.tabs.query({});
      const about = tabs.find((tab) => tab.url === url);
      const other = tabs.find((tab) => tab.url?.endsWith("/popup.html"));
      if (!about || !other) return null;
      const textOn = (tabId?: number) => chrome.action.getBadgeText({ tabId });
      return [await textOn(about.id), await textOn(other.id)];
    }, NOTES);
  await wait.poll(badges).toEqual(["•", ""]);
  const question = popup.getByRole("region", { name: "Wrong profile?" });
  await wait(question).toBeVisible();
  expect(await copies(first, NOTES)).toBe(1);

  await question.getByRole("button", { name: "Move", exact: true }).press("Enter");
  await wait(popup.getByRole("status")).toContainText(`Moved to ${name}.`);
  await wait.poll(() => copies(first, NOTES)).toBe(0);
  expect(await copies(second, NOTES)).toBe(1);
});
