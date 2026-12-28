import { newShared, type Rule, type Shared } from "@layby/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, describe, expect, test, vi } from "vite-plus/test";
import type { OtherName } from "../../tabs/messages";
import type { ClosedTab, OpenTab } from "../../tabs/saved-tab";
import type { Draft } from "./draft";
import { matchesOf } from "./matches";
import { RuleEditor } from "./RuleEditor";
import { RuleList } from "./RuleList";

const common = (key: string, url: string) => ({ key, url, title: `Tab ${key}` });
const open = (key: string, url = `https://a.example/${key}`) =>
  ({ ...common(key, url), state: "open" }) as OpenTab;
const closed = (key: string, url = `https://a.example/${key}`) =>
  ({ ...common(key, url), state: "closed" }) as ClosedTab;

const rule = (id: string, over: Partial<Rule> = {}): Rule => ({
  id,
  when: "tab",
  any: false,
  conditions: [{ look: "site", value: "a.example" }],
  then: { group: "g1" },
  ...over,
});
const shared = (rules: Rule[]): Shared => ({
  ...newShared(),
  rules,
  groups: [
    { id: "g1", name: "One", color: "orange" },
    { id: "g2", name: "Two", color: "blue" },
  ],
});
const draft = (over: Partial<Rule> = {}, isNew = true): Draft => ({
  isNew,
  rule: rule("d", over),
});
const states = (...args: Parameters<typeof matchesOf>) =>
  matchesOf(...args).map(({ key, state }) => `${key} ${state}`);

test("lists open tabs, then closed ones in the order given, leaving out others", () => {
  const tabs = [open("o1"), open("no", "https://b.example/"), open("o2")];
  const gone = [closed("c2"), closed("c1")];
  expect(states(draft(), shared([]), tabs, gone)).toEqual([
    "o1 Open",
    "o2 Open",
    "c2 Closed",
    "c1 Closed",
  ]);
});

test("a link that only names a profile lists every open and closed match by condition", () => {
  const link = draft({ when: "link", then: { profile: "acme" } });
  const tabs = [open("o1"), open("om", "https://b.example/")];
  const gone = [closed("c1"), closed("cm", "https://b.example/")];
  expect(matchesOf(link, shared([]), tabs, gone)).toStrictEqual([
    { key: "o1", url: "https://a.example/o1", title: "Tab o1", state: "Open" },
    { key: "c1", url: "https://a.example/c1", title: "Tab c1", state: "Closed" },
  ]);
});

test("gives 50 from 10,000 closed tabs and reads no further", () => {
  let read = 0;
  const many = Array.from({ length: 10_000 }, (_, i) => ({
    ...closed(`c${i}`),
    get url() {
      read = Math.max(read, i);
      return "https://a.example/";
    },
  }));
  const found = matchesOf(draft(), shared([]), [open("o1")], many);
  expect(found).toHaveLength(50);
  expect(found[49]?.key).toBe("c48");
  expect(read).toBe(48);
});

describe("a higher rule", () => {
  const higher = rule("h", {
    conditions: [{ look: "title", value: "o1" }],
    then: { group: "g2" },
  });
  const tabs = [open("o1"), open("o2")];
  const gone = [closed("o10")];
  const marked = ["o1 Grouped by a higher rule", "o2 Open", "o10 Grouped by a higher rule"];

  const second = (mine = draft({}, false)) => [mine, shared([higher, rule("d")])] as const;

  test("that sets another group is named beside a match", () => {
    expect(states(...second(), tabs, gone)).toEqual(marked);
  });

  test("counts for a rule being edited in the middle, and a lower one doesn't", () => {
    const lower = rule("l", { then: { group: "g2" } });
    expect(states(draft({}, false), shared([higher, rule("d"), lower]), tabs, gone)).toEqual(
      marked,
    );
    expect(states(draft({}, false), shared([rule("d"), lower]), tabs, [])).toEqual([
      "o1 Open",
      "o2 Open",
    ]);
  });

  test("for a link, only a higher link rule can take its group", () => {
    const mine = draft({ when: "link", then: { group: "g1", profile: "acme" } }, false);
    const competingTab = rule("tab", { then: { group: "g2" } });
    const competingLink = rule("link", {
      when: "link",
      conditions: [{ look: "address", value: "a.example/o1*" }],
      then: { group: "g2" },
    });
    const lower = rule("lower", { when: "link", then: { group: "g2" } });
    const rules = shared([competingTab, competingLink, mine.rule, lower]);
    expect(states(mine, rules, tabs, gone)).toStrictEqual(marked);
  });

  test("is not above a new rule, which goes to the top", () => {
    expect(states(draft(), shared([higher]), tabs, [])).toEqual(["o1 Open", "o2 Open"]);
  });

  test.each([
    ["sets the same group", { then: { group: "g1" } }, draft({}, false)],
    ["sets no group", { then: { close: null } }, draft({}, false)],
    ["is for links", { when: "link" as const }, draft({}, false)],
    ["meets a rule that groups nothing", {}, draft({ then: { close: null } }, false)],
  ])("that %s is not mentioned", (_, over, mine) => {
    const rules = shared([{ ...higher, ...over }, rule("d")]);
    expect(states(mine, rules, tabs, [])).toEqual(["o1 Open", "o2 Open"]);
  });
});

describe("the editor", () => {
  beforeAll(() => {
    vi.stubGlobal("chrome", {
      runtime: { getURL: (path: string) => `chrome-extension://x${path}` },
    });
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  const nothing = () => {};
  const shown = (
    mine: Draft,
    tabs: OpenTab[] = [],
    gone: ClosedTab[] | null = [],
    rules = [] as Rule[],
    profiles?: OtherName[],
  ) =>
    renderToStaticMarkup(
      createElement(RuleEditor, {
        draft: mine,
        shared: shared(rules),
        tabs,
        closed: gone,
        onDone: nothing,
        onDelete: nothing,
        onMove: nothing,
        profiles,
      }),
    );
  const empty = "No tabs yet. Matches appear here as you type.";
  const unfinished = "Unfinished pattern. It matches nothing until it’s complete.";
  const unsupported = "Layby can’t use this kind of pattern. Look-ahead and \\1 don’t work here.";
  const pinned = "Pinned tabs come first, sit outside groups, and never close.";

  test("shows open matches while closed tabs aren't known, and stays usable", () => {
    const html = shown(draft(), [open("o1")], null);
    expect(html).toContain("Tab o1");
    expect(html).not.toContain(empty);
    expect(html).toContain(">Done</button>");
    expect(shown(draft(), [open("o1")], [closed("c1")])).toContain("Tab c1");
  });

  test.each([[null], [[]]])("says when nothing matches, with closed tabs %o", (gone) => {
    expect(shown(draft(), [], gone)).toContain(empty);
  });

  test.each([
    ["address-regex", "a(", unfinished],
    ["title-regex", "a(", unfinished],
    ["address-regex", "a(?=b)", unsupported],
    ["title-regex", "(a)\\1", unsupported],
  ] as const)("explains the %s pattern %s and matches nothing with it", (look, value, why) => {
    const html = shown(draft({ conditions: [{ look, value }] }), [open("a(b")]);
    expect(html).toContain(why);
    expect(html).toContain(empty);
  });

  test("says nothing about a good pattern, or brackets that aren't a pattern", () => {
    for (const look of ["address-regex", "title"] as const) {
      const value = look === "title" ? "a(" : "a.*";
      const html = shown(draft({ conditions: [{ look, value }] }));
      expect(html).not.toContain(unfinished);
      expect(html).not.toContain(unsupported);
    }
  });

  test("explains pinning, and then offers no further action", () => {
    const html = shown(draft({ then: { pin: true } }));
    expect(html).toContain(pinned);
    expect(html).not.toContain("Add an action");
    const grouped = shown(draft());
    expect(grouped).not.toContain(pinned);
    expect(grouped).toContain("Add an action");
  });

  const here = [{ id: "here", name: "This profile" }];

  test("a tab editor without profiles keeps the original words and controls", () => {
    const html = shown(draft());
    expect(html).toContain(">I open a tab</span>");
    expect(html).not.toContain('aria-label="What starts this rule"');
    expect(html).not.toContain('aria-label="Profile"');
  });

  test("a link editor shows its kind and marks a missing profile", () => {
    const link = draft({ when: "link", then: { profile: "gone" } });
    const html = shown(link, [], [], [], here);
    expect(html).toContain('aria-label="What starts this rule"');
    expect(html).toContain(">a link from another app</span>");
    expect(html).toContain(">open it in the profile</span>");
    expect(html).toContain('aria-label="Profile"');
    expect(html).toContain(">a profile that&#x27;s gone</span>");
  });

  test("a new rule in the link list opens with an empty site and this profile selected", () => {
    const html = renderToStaticMarkup(
      createElement(RuleList, {
        kind: "link",
        shared: shared([]),
        tabs: [],
        closed: [],
        editing: { from: "" },
        onEditing: nothing,
        onEdit: nothing,
        profiles: here,
      }),
    );
    expect(html).toContain(">a link from another app</span>");
    expect(html).toMatch(/<input[^>]*aria-label="Value for “site is”"[^>]*value=""/);
    expect(html).toContain(">open it in the profile</span>");
    expect(html).toContain(">This profile</span>");
    expect(html).not.toContain(">put it in the group</span>");
    expect(html).not.toContain("Any other link");
  });

  test("the link list keeps a row for a rule whose profile is gone", () => {
    const link = rule("lost", { when: "link", then: { profile: "gone" } });
    const html = renderToStaticMarkup(
      createElement(RuleList, {
        kind: "link",
        shared: shared([link]),
        tabs: [],
        closed: [],
        editing: null,
        onEditing: nothing,
        onEdit: nothing,
        profiles: here,
      }),
    );
    expect(html).toContain('data-rule="lost"');
    expect(html.replace(/<!--.*?-->/g, "")).toContain(
      ">opens in a profile that&#x27;s gone</span>",
    );
  });

  const moves = (html: string) =>
    ["Move up", "Move down"].map((name) => {
      const button = new RegExp(`<button[^>]*>(?:(?!</button>).)*${name}</button>`).exec(html)?.[0];
      return button?.includes('disabled=""');
    });
  const three = [rule("a"), rule("d"), rule("b")];

  test.each([
    ["first", [rule("d"), rule("a")], [true, false]],
    ["in the middle", three, [false, false]],
    ["last", [rule("a"), rule("d")], [false, true]],
    ["first of its kind", [rule("l", { when: "link" }), rule("d"), rule("a")], [true, false]],
  ])("disables moves past the end for a rule that is %s", (_, rules, disabled) => {
    expect(moves(shown(draft({}, false), [], [], rules))).toEqual(disabled);
  });
});
