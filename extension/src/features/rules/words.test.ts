import type { Condition, Rule, RuleGroup, Then } from "@layby/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vite-plus/test";
import type { OtherName } from "../../tabs/messages";
import { RuleSentence } from "./RuleSentence";
import { ACTION_WORDS, CONDITION_WORDS, profileOptions } from "./words";

const groups: RuleGroup[] = [{ id: "g1", name: "Claude", color: "purple" }];

function markup(conditions: Condition[], then: Then, any = false): string {
  const rule: Rule = { id: "r1", when: "tab", any, conditions, then };
  return renderToStaticMarkup(createElement(RuleSentence, { rule, groups }));
}

/** The arrow is an icon, and the parts of the result are set apart by space, not commas. */
const read = (html: string) =>
  html
    .replace(/<svg.*?<\/svg><span[^>]*>/g, " → ")
    .replaceAll("</span><span", "</span>, <span")
    .replace(/<[^>]+>/g, "");

const localhost: Condition = { look: "site", value: "localhost" };

test("a rule reads as a sentence, with its values in bold", () => {
  const html = markup([localhost], { group: "g1", close: 12 * 60 * 60_000 });
  expect(read(html)).toBe("Site is localhost → Claude, closes after 12 hours");
  expect(html).toContain("<b>localhost</b>");
  expect(html).toContain("background:var(--group-purple)");
});

test.each([
  ["site", "Site is x.example → pinned"],
  ["address", "Address is like x.example → pinned"],
  ["title", "Title contains x.example → pinned"],
  ["address-regex", "Address matches regex x.example → pinned"],
  ["title-regex", "Title matches regex x.example → pinned"],
] as const)("words the %s condition", (look, sentence) => {
  expect(read(markup([{ look, value: "x.example" }], { pin: true })).replace(/, /g, "")).toBe(
    sentence,
  );
});

test.each([
  [{ group: "g1" }, "Claude"],
  [{ place: "start" }, "at the start"],
  [{ place: "end" }, "at the end"],
  [{ close: 20 * 60_000 }, "closes after 20 minutes"],
  [{ close: 2 * 3_600_000 }, "closes after 2 hours"],
  [{ close: 86_400_000 }, "closes after 1 day"],
  [{ close: 3 * 86_400_000 }, "closes after 3 days"],
  [{ close: 14 * 86_400_000 }, "closes after 2 weeks"],
  [{ close: null }, "never closes"],
  [{ group: "gone" }, "Nothing yet"],
  [{}, "Nothing yet"],
] satisfies [Then, string][])("words the result %o", (then, result) => {
  expect(read(markup([localhost], then))).toBe(`Site is localhost → ${result}`);
});

test.each([
  ["acme", "Site is localhost → opens in Acme"],
  ["gone", "Site is localhost → opens in a profile that's gone"],
])("words a link rule for profile %s", (profile, sentence) => {
  const rule: Rule = {
    id: "r1",
    when: "link",
    any: false,
    conditions: [localhost],
    then: { profile },
  };
  const profiles: OtherName[] = [
    { id: "here", name: "This profile" },
    { id: "acme", name: "Acme" },
  ];
  const html = renderToStaticMarkup(createElement(RuleSentence, { rule, groups, profiles }));
  expect(read(html).replaceAll("&#x27;", "'")).toBe(sentence);
});

test.each([
  [[{ id: "here", name: "This profile" }], [{ value: "here", text: "This profile" }]],
  [
    [
      { id: "here", name: "This profile" },
      { id: "acme", name: "Acme" },
    ],
    [
      { value: "here", text: "This profile" },
      { value: "acme", text: "Acme" },
    ],
  ],
] satisfies [OtherName[], { value: string; text: string }[]][])(
  "offers exactly the available profiles %o",
  (profiles, options) => {
    expect(profileOptions(profiles)).toStrictEqual(options);
  },
);

describe("two conditions", () => {
  const two: Condition[] = [
    { look: "site", value: "a.example" },
    { look: "site", value: "b.example" },
  ];

  test("of one kind say the words once", () => {
    expect(read(markup(two, { close: null }, true))).toBe(
      "Site is a.example or b.example → never closes",
    );
    expect(read(markup(two, { close: null }))).toBe(
      "Site is a.example and b.example → never closes",
    );
  });

  test("of different kinds say both", () => {
    const mixed: Condition[] = [two[0]!, { look: "title", value: " " }];
    expect(read(markup(mixed, { close: null }, true))).toBe(
      "Site is a.example or title contains … → never closes",
    );
  });
});

test("the editor's wording for each condition and action is the prototype's", () => {
  expect(Object.values(CONDITION_WORDS).map(({ words }) => words)).toEqual([
    "site is",
    "address is like",
    "title contains",
    "address matches regex",
    "title matches regex",
  ]);
  expect(Object.values(ACTION_WORDS).map(({ choose }) => choose)).toEqual([
    "put it in the group",
    "pin it",
    "place it at the",
    "close it after",
    "never close it",
    "open it in the profile",
  ]);
});
