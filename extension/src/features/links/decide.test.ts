import { newShared, readRules, type Rule } from "@layby/shared";
import { describe, expect, test } from "vite-plus/test";
import type { HelperState } from "../../chrome/session";
import type { ClosedTab } from "../../tabs/saved-tab";
import { decide, type Fate, type Given, lastSentTo } from "./decide";

const HOME = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";
const FREELANCE = "b1a62452-89df-4450-843c-4e4f82a57864";
const HERE = "8f99b72f-9218-42bf-9876-cb7579adb5a9";
const GONE = "48c177a4-303d-435f-b910-9c90a99199fa";

const others = [
  { id: FREELANCE, name: "Freelance", here: true },
  { id: HOME, name: "Home", here: false },
];
const rule = (site: string, then: Rule["then"], when: Rule["when"] = "link"): Rule => ({
  id: crypto.randomUUID(),
  when,
  any: false,
  conditions: [{ look: "site", value: site }],
  then,
});
const titled = (look: "title" | "title-regex", value: string): Rule => ({
  ...rule("", { profile: HOME }),
  conditions: [{ look, value }],
});
const link = {
  url: "https://birch.example/signed-in",
  title: "Birch",
  asked: "https://acme.example/report",
};
const LANDED = link.url;
const CLICKED = link.asked;
const tab = (key: string, url: string, lastUsed = 0) => ({ key, url, lastUsed });

const leave: Fate = { do: "leave" };
const send = (to: string): Fate => ({ do: "send", to });
const go = (key: string) => ({ do: "go", key }) as const;
const ask = (to = FREELANCE): Fate => ({ do: "ask", to });

const decided = (rules: Rule[], given: Partial<Given> = {}, helper: HelperState = "here") =>
  decide(link, {
    rules: readRules({ ...newShared(), rules }, true),
    view: { helper, others },
    me: HERE,
    open: [],
    lastSent: null,
    isStarting: false,
    asks: true,
    ...given,
  });

describe("a profile for any other link", () => {
  test.each<[string, Rule[], Partial<Given>, Fate]>([
    ["takes a link no rule covers", [], { otherLink: HOME }, send(HOME)],
    [
      "takes it even when another site was last sent elsewhere",
      [],
      { otherLink: HOME, lastSent: FREELANCE },
      send(HOME),
    ],
    [
      "gives way to a rule",
      [rule("birch.example", { profile: FREELANCE })],
      { otherLink: HOME },
      send(FREELANCE),
    ],
    [
      "leaves a link whose rule names this profile",
      [rule("birch.example", { profile: HERE })],
      { otherLink: HOME },
      leave,
    ],
    [
      "leaves it asked about when the rule's profile has gone",
      [rule("birch.example", { profile: GONE })],
      { otherLink: HOME },
      ask(),
    ],
    ["changes nothing when it has gone itself", [], { otherLink: GONE }, ask()],
    ["leaves a page that may be a start page", [], { otherLink: HOME, isStarting: true }, leave],
    [
      "leaves a page that's already open here",
      [],
      { otherLink: HOME, open: [tab("there", CLICKED)] },
      go("there"),
    ],
  ])("%s", (_, rules, given, fate) => {
    expect(decided(rules, given)).toEqual(fate);
  });

  test("isn't asked when the person wants no question", () => {
    expect(decided([], { asks: false })).toEqual(leave);
  });
});

describe("a link from another app", () => {
  test.each<[string, Rule[], Fate]>([
    ["goes where a rule for its page says", [rule("birch.example", { profile: HOME })], send(HOME)],
    [
      "goes where a rule for the clicked address says",
      [rule("acme.example", { profile: HOME })],
      send(HOME),
    ],
    [
      "goes by its page before the clicked address",
      [rule("acme.example", { profile: FREELANCE }), rule("birch.example", { profile: HOME })],
      send(HOME),
    ],
    [
      "stays when its page belongs here, whatever the clicked address says",
      [rule("acme.example", { profile: HOME }), rule("birch.example", { profile: HERE })],
      leave,
    ],
    [
      "goes where the higher of two rules says",
      [rule("birch.example", { profile: FREELANCE }), rule("birch.example", { profile: HOME })],
      send(FREELANCE),
    ],
    [
      "goes where a lower rule says when the higher one names no profile",
      [rule("birch.example", { pin: true }), rule("birch.example", { profile: HOME })],
      send(HOME),
    ],
    ["stays when its rule names this profile", [rule("birch.example", { profile: HERE })], leave],
    ["is asked about when no rule matches", [rule("cedar.example", { profile: HOME })], ask()],
    [
      "is asked about when its rule names a profile that's gone",
      [rule("birch.example", { profile: GONE }), rule("birch.example", { profile: HOME })],
      ask(),
    ],
    [
      "is asked about when only a tab rule names a profile",
      [rule("birch.example", { profile: HOME }, "tab")],
      ask(),
    ],
    ["is asked about when only a rule for its title matches", [titled("title", "birch")], ask()],
    [
      "is asked about when only a regex for its title matches",
      [titled("title-regex", "^Birch$")],
      ask(),
    ],
    [
      "goes where a lower rule says when the higher one looks at the title",
      [titled("title", "birch"), rule("birch.example", { profile: FREELANCE })],
      send(FREELANCE),
    ],
  ])("%s", (_, rules, fate) => {
    expect(decided(rules)).toEqual(fate);
  });

  const toHome = [rule("birch.example", { profile: HOME })];
  const toHere = [rule("birch.example", { profile: HERE })];

  test.each<[string, Rule[], Partial<Given>, Fate]>([
    [
      "goes to a tab with the landing page and keeps the clicked address",
      [],
      { open: [tab("a", LANDED)] },
      { ...go("a"), closedUrl: CLICKED },
    ],
    ["goes to a tab with the clicked address", [], { open: [tab("a", CLICKED)] }, go("a")],
    [
      "goes to the page it led to before the clicked address",
      [],
      { open: [tab("a", CLICKED, 9), tab("b", LANDED, 1)] },
      go("b"),
    ],
    [
      "goes to the one used last of two",
      [],
      { open: [tab("a", LANDED, 1), tab("b", LANDED, 9), tab("c", LANDED, 5)] },
      { ...go("b"), closedUrl: CLICKED },
    ],
    [
      "isn't already open when only the part after ? differs",
      [],
      { open: [tab("a", `${LANDED}?page=2`)] },
      ask(),
    ],
    [
      "is sent by its rule even when it's open here",
      toHome,
      { open: [tab("a", LANDED)] },
      send(HOME),
    ],
    [
      "goes to its open tab when its rule names this profile",
      toHere,
      { open: [tab("a", LANDED)] },
      { ...go("a"), closedUrl: CLICKED },
    ],
    [
      "goes to its open tab just after Chrome starts",
      [],
      { open: [tab("a", LANDED)], isStarting: true },
      { ...go("a"), closedUrl: CLICKED },
    ],
    ["is sent by its rule just after Chrome starts", toHome, { isStarting: true }, send(HOME)],
    ["isn't asked about just after Chrome starts", [], { isStarting: true }, leave],
    ["is offered the profile its site last went to", [], { lastSent: HOME }, ask(HOME)],
    ["is offered the first profile when that one is gone", [], { lastSent: GONE }, ask(FREELANCE)],
    [
      "isn't asked about without another profile",
      [],
      { view: { helper: "here", others: [] } },
      leave,
    ],
    ["isn't kept here by a rule while this profile has no id", [], { me: undefined }, ask()],
  ])("%s", (_, rules, given, fate) => {
    expect(decided(rules, given)).toEqual(fate);
  });

  const away: HelperState[] = [
    "connecting",
    "not-installed",
    "not-allowed",
    "stopped",
    "old-helper",
    "old-layby",
  ];
  test.each(away)("with the helper %s, stays without a question", (helper) => {
    expect(decided(toHome, {}, helper)).toEqual(leave);
    expect(decided([], {}, helper)).toEqual(leave);
  });
  test.each(away)("with the helper %s, still goes to its open tab", (helper) => {
    expect(decided(toHome, { open: [tab("a", LANDED)] }, helper)).toEqual({
      ...go("a"),
      closedUrl: CLICKED,
    });
  });
});

describe("where a site last went", () => {
  const closed = (url: string, why: ClosedTab["why"]) => ({ url, why }) as ClosedTab;
  const to = (id: string) => ({ kind: "moved", to: id, name: "" }) as const;

  test.each<[string, ClosedTab[], string | null]>([
    [
      "is where its newest tab was moved",
      [
        closed("https://birch.example/new", to(HOME)),
        closed("https://birch.example/", to(FREELANCE)),
      ],
      HOME,
    ],
    [
      "passes over tabs that closed another way",
      [closed(LANDED, { kind: "person" }), closed("https://birch.example/", to(FREELANCE))],
      FREELANCE,
    ],
    [
      "passes over profiles that are gone",
      [closed(LANDED, to(GONE)), closed("https://birch.example/", to(FREELANCE))],
      FREELANCE,
    ],
    ["is the same on another port", [closed("https://birch.example:8443/", to(HOME))], HOME],
    [
      "isn't where another part of the site went",
      [closed("https://docs.birch.example/", to(HOME))],
      null,
    ],
    ["is nowhere when nothing was moved", [closed(LANDED, { kind: "duplicate" })], null],
  ])("%s", (_, tabs, expected) => {
    expect(lastSentTo(LANDED, tabs, others)).toBe(expected);
  });
});
