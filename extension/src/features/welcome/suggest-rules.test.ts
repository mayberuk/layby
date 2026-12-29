import { newShared, type Rule, type Shared } from "@layby/shared";
import { expect, test } from "vite-plus/test";
import { suggestRules } from "./suggest-rules";

const DAY = 86_400_000;
const HOUR = 3_600_000;

const tabs = (...urls: string[]) =>
  urls.map((url, index) => ({ url, title: "Page", windowId: 1, index }));

/** What each suggestion says, without the made-up ids. */
const said = (urls: string[], shared: Shared = newShared()) =>
  suggestRules(tabs(...urls), shared).map(({ rule, group, open }) => ({
    when: rule.when,
    if: rule.conditions.map(({ look, value }) => `${look} ${value}`),
    then: { ...rule.then, ...(rule.then.group !== undefined && { group: group?.name }) },
    open,
  }));

const site = (value: string, then: object, open = 1) => ({
  when: "tab",
  if: [`site ${value}`],
  then,
  open,
});

const like = (value: string, open = 1) => ({
  when: "tab",
  if: [`address ${value}`],
  then: { close: 2 * HOUR },
  open,
});

test.each([
  ["no tabs", [], []],
  ["one tab of an ordinary site", ["https://docs.acme.example/a"], []],
  [
    "two tabs of a site",
    ["https://gitlab.acme.example/1", "https://gitlab.acme.example/2"],
    [site("gitlab.acme.example", { group: "Gitlab", close: 3 * DAY }, 2)],
  ],
  [
    "a name from the first label that isn't www",
    ["https://www.acme.example/1", "https://www.acme.example/2"],
    [site("www.acme.example", { group: "Acme", close: 3 * DAY }, 2)],
  ],
  ["localhost with a port", ["http://localhost:4100/"], [site("localhost", { close: 12 * HOUR })]],
  [
    "127.0.0.1 gets no group",
    ["http://127.0.0.1:80/a", "http://127.0.0.1:81/b"],
    [site("127.0.0.1", { close: 12 * HOUR }, 2)],
  ],
  [
    "a search site",
    ["https://search.example/?q=jitter"],
    [site("search.example", { close: 2 * HOUR })],
  ],
  ["a calendar", ["https://calendar.example/week"], [site("calendar.example", { pin: true })]],
  ["Google results", ["https://www.google.com/search?q=jitter"], [like("www.google.com/search?*")]],
  [
    "Google results elsewhere",
    ["https://google.co.uk/search?q=a"],
    [like("google.co.uk/search?*")],
  ],
  ["Bing results", ["https://www.bing.com/search?q=a"], [like("www.bing.com/search?*")]],
  ["DuckDuckGo results", ["https://duckduckgo.com/?q=a"], [like("duckduckgo.com/?*q=*")]],
  ["the DuckDuckGo front page", ["https://duckduckgo.com/"], []],
  ["a tab that isn't a web page", ["chrome://newtab/", "chrome://settings/", "about:blank"], []],
  [
    "two sites that would share a name",
    [
      "https://docs.acme.example/1",
      "https://docs.acme.example/2",
      "https://docs.birch.example/1",
      "https://docs.birch.example/2",
    ],
    [
      site("docs.acme.example", { group: "docs.acme.example", close: 3 * DAY }, 2),
      site("docs.birch.example", { group: "docs.birch.example", close: 3 * DAY }, 2),
    ],
  ],
  [
    "a name Layby keeps for itself",
    ["https://dormant.example/1", "https://dormant.example/2"],
    [site("dormant.example", { group: "dormant.example", close: 3 * DAY }, 2)],
  ],
])("suggests for %s", (_, urls, expected) => {
  expect(said(urls)).toEqual(expected);
});

test("gives at most four, the sites with the most tabs first, then in tab order", () => {
  const urls = [
    "http://localhost/",
    "https://calendar.example/",
    "https://search.example/",
    "https://birch.example/1",
    "https://birch.example/2",
    "https://birch.example/3",
    "https://calendar.birch.example/",
  ];
  // Given out of order, to show that the tab bar's order decides.
  const offers = suggestRules(tabs(...urls).reverse(), newShared());

  expect(offers.map(({ rule }) => rule.conditions[0]?.value)).toEqual([
    "birch.example",
    "localhost",
    "calendar.example",
    "search.example",
  ]);
});

test("leaves out a site that a tab rule already covers, and not one a link rule names", () => {
  const rule = (id: string, when: Rule["when"], value: string, then: Rule["then"]): Rule => ({
    id,
    when,
    any: false,
    conditions: [{ look: "site", value }],
    then,
  });
  const shared: Shared = {
    ...newShared(),
    rules: [
      rule("a", "tab", "localhost", { close: null }),
      rule("b", "link", "calendar.example", { profile: "home" }),
    ],
  };

  expect(said(["http://localhost/", "https://calendar.example/"], shared)).toEqual([
    site("calendar.example", { pin: true }),
  ]);
});

test("uses a group that has the name already, and gives new ones colours not in use", () => {
  const shared: Shared = {
    ...newShared(),
    groups: [{ id: "old", name: "Birch", color: "orange" }],
  };
  const offers = suggestRules(
    tabs(
      "https://birch.example/1",
      "https://birch.example/2",
      "https://cedar.example/1",
      "https://cedar.example/2",
    ),
    shared,
  );

  expect(offers.map(({ rule, group }) => [rule.then.group, group?.color])).toEqual([
    ["old", undefined],
    [offers[1]?.group?.id, "purple"],
  ]);
});
