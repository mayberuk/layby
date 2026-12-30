import { type CDPSession, expect, type Page, test as base } from "@playwright/test";

import {
  copies,
  notJustStarted,
  otherProfile,
  send,
  type TwoProfiles,
  wait,
  withTwoProfiles,
} from "./extension";

const REPORT = "http://acme.example/report";

/** Links are on, no rule is made yet, and Layby may show its card on websites. */
const test = base.extend<{ profiles: TwoProfiles }>({
  profiles: async ({}, use) => {
    await withTwoProfiles({ hasAccess: true }, async (profiles) => {
      await send(profiles.first, { do: "links", on: true });
      await notJustStarted(profiles.first);
      await use(profiles);
    });
  },
});

type Node = Awaited<ReturnType<typeof documentOf>>;

const documentOf = async (session: CDPSession) =>
  (await session.send("DOM.getDocument", { depth: -1, pierce: true })).root;

const inside = (node: Node): Node[] =>
  [...(node.children ?? []), ...(node.shadowRoots ?? [])].flatMap((each) => [
    each,
    ...inside(each),
  ]);
const textOf = (node: Node): string =>
  node.nodeName === "#text" ? node.nodeValue : (node.children ?? []).map(textOf).join("");

// The card's shadow root is closed to the page, and so to Playwright's locators.
async function inCard<T>(
  page: Page,
  read: (nodes: Node[], session: CDPSession) => Promise<T> | T,
): Promise<T> {
  const session = await page.context().newCDPSession(page);
  try {
    const root = inside(await documentOf(session)).find((node) => node.shadowRootType === "closed");
    return await read(root ? inside(root) : [], session);
  } finally {
    await session.detach();
  }
}

/** The heading of the card on the page with this address, or null. */
async function cardOn(context: TwoProfiles["context"], url: string): Promise<string | null> {
  const page = context.pages().find((each) => each.url() === url);
  if (!page) return null;
  return inCard(page, (nodes) => {
    const heading = nodes.find((node) => node.nodeName === "H2");
    return heading ? textOf(heading) : null;
  }).catch(() => null); // The page can close or load while it's read.
}

/** Clicks where a button of the card is, with the mouse. */
async function clickOnCard(page: Page, label: string): Promise<void> {
  const [x, y] = await inCard(page, async (nodes, session) => {
    const button = nodes.find((node) => node.nodeName === "BUTTON" && textOf(node) === label)!;
    const { model } = await session.send("DOM.getBoxModel", { nodeId: button.nodeId });
    const [left, top, right, , , bottom] = model.content as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    return [(left + right) / 2, (top + bottom) / 2] as const;
  });
  await page.mouse.click(x, y);
}

/** The card's heading, and whether it's waiting for an answer to be carried out. */
const cardNow = (page: Page) =>
  inCard(page, (nodes) => {
    const heading = nodes.find((node) => node.nodeName === "H2");
    const card = nodes.find((node) => node.nodeName === "SECTION");
    const busy = card?.attributes?.[card.attributes.indexOf("aria-busy") + 1];
    return heading ? `${textOf(heading)} ${busy}` : "";
  });

/** Presses a button of the card, again until it counts: a card ignores the pointer at first. */
async function pressOnCard(page: Page, label: string): Promise<void> {
  const before = await cardNow(page);
  await expect(async () => {
    await clickOnCard(page, label);
    if (!page.isClosed()) expect(await cardNow(page)).not.toBe(before);
  }).toPass();
}

test.slow();

test(
  "a moved link asks there whether to do it every time, and then goes by itself",
  { tag: "@smoke" },
  async ({ profiles: { context, first, second, openFromApp } }) => {
    const card = () => cardOn(context, REPORT);
    const page = () => context.pages().find((each) => each.url() === REPORT)!;

    openFromApp(REPORT);
    await wait.poll(card).toBe("Wrong profile?");
    expect(await copies(first, REPORT)).toBe(1);
    await pressOnCard(page(), "Move");

    await wait.poll(() => copies(first, REPORT)).toBe(0);
    await wait.poll(card).toBe("Moved here");
    expect(await copies(second, REPORT)).toBe(1);
    await pressOnCard(page(), "Always");
    await wait.poll(card).toBe("Rule saved");
    const me = (await otherProfile(first, true)).id;
    const rules = () =>
      first.evaluate(async () => {
        type Saved = { settings: { shared: { rules: { then: object }[] } } };
        const { settings } = await chrome.storage.local.get<Saved>("settings");
        return settings.shared.rules.map(({ then }) => then);
      });
    await wait.poll(rules).toEqual([{ profile: me }]);

    await second.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url });
      await chrome.tabs.remove(tab!.id!);
    }, REPORT);
    openFromApp(REPORT);
    await wait.poll(() => copies(second, REPORT)).toBe(1);
    await wait.poll(() => copies(first, REPORT)).toBe(0);
  },
);

for (const [trick, play, undo] of [
  [
    "makes the card see-through",
    "document.documentElement.lastElementChild.style.setProperty('opacity', '0.01', 'important')",
    "document.documentElement.lastElementChild.style.setProperty('opacity', '1', 'important')",
  ],
  [
    "draws over the card",
    `const cover = document.body.appendChild(document.createElement("div"));
     cover.id = "cover";
     cover.popover = "manual";
     cover.style.cssText = "position:fixed;inset:0;margin:0;width:100%;height:100%;background:#fff;pointer-events:none";
     cover.showPopover();`,
    "document.getElementById('cover').remove()",
  ],
] as const) {
  test(`a click doesn't count while the page ${trick}`, async ({
    profiles: { context, first, openFromApp },
  }) => {
    openFromApp(REPORT);
    await wait.poll(() => cardOn(context, REPORT)).toBe("Wrong profile?");
    const page = context.pages().find((each) => each.url() === REPORT)!;
    // Longer than the card's own wait, so that only the trick can be what stops the click.
    await page.waitForTimeout(1_000);
    await page.evaluate(play);
    await page.waitForTimeout(1_000);

    await clickOnCard(page, "Move");
    expect(await cardNow(page)).toBe("Wrong profile? false");
    expect(await copies(first, REPORT)).toBe(1);

    await page.evaluate(undo);
    await pressOnCard(page, "Move");
    await wait.poll(() => copies(first, REPORT)).toBe(0);
  });
}

test("a link that's already open goes to that tab, and another copy opens when asked for", async ({
  profiles: { context, first, openFromApp },
}) => {
  const open = await first.evaluate(async (url) => {
    const { id } = await chrome.tabs.create({ url, active: false });
    return id!;
  }, REPORT);
  const isInFront = () => first.evaluate(async (id) => (await chrome.tabs.get(id)).active, open);
  await wait.poll(() => context.pages().some((page) => page.url() === REPORT)).toBe(true);
  expect(await isInFront()).toBe(false);

  openFromApp(REPORT);
  await wait.poll(isInFront).toBe(true);
  await wait.poll(() => cardOn(context, REPORT)).toBe("This was already open");
  await wait.poll(() => copies(first, REPORT)).toBe(1);

  await pressOnCard(
    context.pages().find((page) => page.url() === REPORT)!,
    "Open another copy",
  );
  await wait.poll(() => copies(first, REPORT)).toBe(2);
  expect(await isInFront()).toBe(false);
});
