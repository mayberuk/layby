import { newShared, type Rule, type Shared } from "@layby/shared";
import type { ProfilesView } from "../src/chrome/session";
import type { Card } from "../src/tabs/messages";
import type { ClosedTab, OpenTab, SnoozedTab, Why } from "../src/tabs/saved-tab";
import type { PretendTab } from "../src/testing/pretend-chrome";

/** Tuesday 29 December 2026, 2:10 pm. */
export const NOW = new Date(2026, 11, 29, 14, 10).getTime();

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type Scene = {
  windows: PretendTab[][];
  closed: ClosedTab[];
  /** Buttons pressed in this order, each named by how its label or text starts. */
  press?: string[];
  /** Typed into the search box. */
  type?: string;
  /** The popup's first read of the database fails. */
  unreadable?: boolean;
  /** Shows Settings with these rules, rather than the popup. */
  rules?: Shared;
  /** Link handling is on in this profile. */
  linksOn?: boolean;
  /** What the background code says about the helper, instead of the pretend Chrome's none. */
  profiles?: ProfilesView;
  /** The rules behind a popup scene. */
  shared?: Shared;
  /** Long enough ago that the first week is over for a popup scene, and now for Settings. */
  installedAt?: number;
  snoozed?: SnoozedTab[];
  /** Set on the open tabs with these titles, for states that take time to reach. */
  marks?: Record<string, Partial<OpenTab>>;
  /** Shows a page with these cards drawn on it in turn, rather than the popup. */
  cards?: Card[];
  /** What Settings is asked to open, such as "rule=…". */
  at?: string;
  /** Text the screen holds once it shows what the scene is for. */
  shows: string;
};

function tab(address: string, title: string, idle: number, more?: Partial<PretendTab>): PretendTab {
  return { url: `https://${address}`, title, lastAccessed: NOW - idle * HOUR, ...more };
}

const reviews = { group: { title: "Reviews", color: "orange" } };
const current = tab("gitlab.acme.example/pay/471", "!471 Retry backoff", 0, {
  ...reviews,
  active: true,
});
const calendar = tab("calendar.example/week", "Calendar, this week", 5, { pinned: true });
const goBackoff = tab("goblog.example/backoff", "Backoff in Go, explained", 16);
const others = [
  tab("gitlab.acme.example/pay/482", "!482 Fix flaky test", 9, reviews),
  tab("gitlab.acme.example/pay/479", "!479 Rate limits", 58, reviews),
  tab("localhost:4100", "localhost:4100", 3, { group: { title: "Claude", color: "purple" } }),
  tab("docs.example.com/retry-design", "Retry design doc", 40, {
    group: { title: "Reading", color: "blue" },
  }),
  tab("keebshop.example/q1", "Q1 keyboard, on sale", 31, {
    group: { title: "Errands", color: "pink" },
  }),
  tab("search.example/?q=jitter", "jitter vs backoff", 1.3),
  calendar,
];
const timePackage = tab("pkg.example/time", "Go time package", 30);

function closedTabs(list: { url?: string; title?: string; why?: Why }[]): ClosedTab[] {
  return list.map(({ url = "", title = "", why = { kind: "person" } }, at) => ({
    key: `closed-${at}`,
    version: 1,
    url,
    title,
    windowId: 1,
    index: 0,
    pinned: false,
    group: null,
    active: false,
    openedAt: NOW - 100 * HOUR,
    lastUsed: NOW - 90 * HOUR,
    kept: false,
    pinnedBy: null,
    movedByHand: false,
    dormant: false,
    fromApp: false,
    askedForCopy: false,
    audible: false,
    joined: null,
    backAt: null,
    state: "closed",
    closedAt: NOW - (at + 1) * HOUR,
    why,
  }));
}

function snoozedTabs(list: { url: string; title: string; hours: number }[]): SnoozedTab[] {
  return closedTabs(list).map((record, at) => ({
    ...record,
    key: `snoozed-${at}`,
    state: "snoozed",
    snoozedAt: NOW - HOUR,
    until: NOW + list[at]!.hours * HOUR,
  }));
}

const unused = (days: number): { why: Why } => ({ why: { kind: "unused", ms: days * DAY } });
const old = [
  { ...tab("pgnotes.example/pools", "Connection pool limits, explained", 0), ...unused(14) },
  { ...tab("gitlab.acme.example/pay/465", "!465 Idempotency keys", 0), ...unused(3) },
  { ...tab("billing.example/2041", "Invoice 2041 for Bright Co", 0), ...unused(1) },
  {
    ...tab("metrics.acme.example/checkout", "Checkout error rate", 0),
    why: { kind: "duplicate" } as const,
  },
];

const site = (value: string) => ({ look: "site" as const, value });
const tabRule = (
  id: string,
  conditions: Rule["conditions"],
  then: Rule["then"],
  any = false,
): Rule => ({ id, when: "tab", any, conditions, then });

const payRequests = {
  look: "address" as const,
  value: "gitlab.acme.example/pay/*",
  example: "gitlab.acme.example/pay/471",
};

const everydayRules: Shared = {
  ...newShared(),
  groups: [
    { id: "reviews", name: "Reviews", color: "orange" },
    { id: "claude", name: "Claude", color: "purple" },
    { id: "reading", name: "Reading", color: "blue" },
    { id: "errands", name: "Errands", color: "pink" },
  ],
  order: ["reviews", "claude", "reading", "errands", "other", "dormant"],
  rules: [
    tabRule("reviews", [payRequests], { group: "reviews", close: 3 * DAY }),
    tabRule("claude", [site("localhost")], { group: "claude", close: 12 * HOUR }),
    tabRule(
      "reading",
      [site("docs.example.com"), site("pgnotes.example")],
      { group: "reading", close: 14 * DAY },
      true,
    ),
    tabRule("errands", [{ look: "title", value: "on sale" }], { group: "errands", close: 3 * DAY }),
    tabRule("search", [site("search.example")], { close: 2 * HOUR }),
    tabRule("calendar", [site("calendar.example")], { pin: true }),
  ],
};

const editedRules: Shared = {
  ...everydayRules,
  rules: everydayRules.rules.map((rule) =>
    rule.id === "reviews"
      ? { ...rule, any: true, conditions: [payRequests, { look: "title", value: "retry" }] }
      : rule,
  ),
};

const linkRule = (id: string, value: string, profile: string): Rule => ({
  id,
  when: "link",
  any: false,
  conditions: [site(value)],
  then: { profile },
});

const withLinkRules: Shared = {
  ...everydayRules,
  rules: [
    linkRule("keebs", "keebshop.example", "Home"),
    linkRule("gitlab", "gitlab.acme.example", "Acme"),
    ...everydayRules.rules,
  ],
};

const longName = "Every review of the quarterly retry budget ".repeat(3);
const longRules: Shared = {
  ...everydayRules,
  groups: [{ id: "reviews", name: longName, color: "orange" }],
  order: ["reviews", "other", "dormant"],
  rules: [
    tabRule(
      "long",
      [{ look: "address", value: `acme.example/${"a-very-long-path-segment".repeat(6)}/*` }],
      { group: "reviews", close: 3 * DAY },
    ),
  ],
};

// The second window's tab is in front there, so it counts as used now.
const everyday = [[current, ...others, goBackoff], [timePackage]];

const asleep = { "Backoff in Go, explained": { dormant: true } };
/** Settings with its everyday rules, at one pane and with one thing known of the helper. */
const settings = (at: string, shows: string, profiles?: ProfilesView): Scene => ({
  windows: everyday,
  closed: closedTabs(old),
  rules: everydayRules,
  at,
  profiles,
  shows,
});
const helper = (profiles: ProfilesView, shows: string) =>
  settings("pane=profiles", shows, profiles);

const otherProfile = (name: string, here: boolean) => ({ id: name, name, here });
const otherProfiles = [otherProfile("Acme", true), otherProfile("Home", false)];

/** What the popup's scenes show, as the prototype has it. */
const usual = { windows: everyday, shared: everydayRules, marks: asleep };

/** The popup with a question about the current tab. */
const asking = (kind: "wrong" | "moved" | "rule-saved" | "open-already"): Scene => ({
  ...usual,
  closed: [],
  marks: {
    ...asleep,
    "!471 Retry backoff": {
      question: {
        kind,
        url: "https://gitlab.acme.example/pay/471",
        at: NOW,
        // Layby drops a "Rule saved" question whose rule is gone.
        rule: kind === "rule-saved" ? "reviews" : undefined,
      },
    },
  },
  profiles: { helper: "here", others: otherProfiles },
  shows: {
    wrong: "Wrong profile?",
    moved: "Moved here",
    "rule-saved": "Rule saved",
    "open-already": "already open",
  }[kind],
});

const onPage = (...cards: Card[]): Scene => ({ windows: everyday, closed: [], cards, shows: "" });

const wrongCard = {
  key: "offsite",
  kind: "wrong" as const,
  here: "Acme",
  others: [
    { id: "Freelance", name: "Freelance" },
    { id: "Home", name: "Home" },
  ],
  to: "Freelance",
  stays: false,
};
const movedCard: Card = { key: "offsite", kind: "moved", here: "Freelance" };
const openCard: Card = { key: "offsite", kind: "open-already" };

export const scenes: Record<string, Scene> = {
  "question-wrong": asking("wrong"),
  "question-moved": asking("moved"),
  "question-saved": asking("rule-saved"),
  "question-open": asking("open-already"),
  "card-wrong": onPage(wrongCard),
  "card-no-access": onPage({ ...wrongCard, stays: true }),
  "card-moved": onPage(movedCard),
  "card-saved": onPage({ key: "offsite", kind: "rule-saved", here: "Freelance" }),
  "card-open": onPage(openCard),
  "card-replaced": onPage(movedCard, openCard),
  // The background code of this scene refuses this one.
  "card-refused": onPage({ ...movedCard, key: "refused" }),
  tabs: { ...usual, closed: closedTabs(old), shows: "Closes today" },
  snooze: { ...usual, closed: closedTabs(old), press: ["Snooze"], shows: "Snooze until" },
  back: {
    windows: [
      [
        { ...others[0]!, active: true, lastAccessed: NOW },
        { ...current, active: false },
        ...others.slice(1),
        goBackoff,
      ],
      [timePackage],
    ],
    shared: everydayRules,
    marks: { ...asleep, "!471 Retry backoff": { backAt: NOW } },
    closed: closedTabs(old),
    shows: "Just back",
  },
  "first-week": {
    windows: [
      [
        current,
        tab("billing.example/2041", "Invoice 2041 for Bright Co", 100),
        tab("pgnotes.example/pools", "Connection pool limits, explained", 80),
      ],
    ],
    installedAt: NOW - 2 * DAY,
    closed: [],
    press: ["Would have closed"],
    shows: "Closing starts",
  },
  move: {
    windows: [
      [
        tab(
          "docs.example.com/retry-budget",
          "Quarterly summary of every retry budget ".repeat(3),
          0,
          {
            active: true,
          },
        ),
      ],
    ],
    shared: everydayRules,
    closed: [],
    profiles: { helper: "here", others: otherProfiles },
    press: ["Move"],
    shows: "Move to another profile",
  },
  search: {
    windows: [[current, ...others], [timePackage]],
    closed: closedTabs([goBackoff, ...old]),
    snoozed: snoozedTabs([
      { url: "https://goblog.example/jitter", title: "Backoff with jitter", hours: 20 },
    ]),
    type: "backoff",
    shows: "Closed",
  },
  long: {
    windows: [
      [
        tab(
          `acme.example/${"reports/quarterly-summary/".repeat(9)}`,
          "Quarterly summary of every retry budget ".repeat(6),
          0,
          { active: true },
        ),
        tab(
          `docs.example.com/${"a-very-long-path-segment/".repeat(9)}`,
          "Notes_without_a_single_space_to_break_on_".repeat(6),
          2,
        ),
        ...others,
      ],
    ],
    closed: [],
    marks: { "!482 Fix flaky test": { backAt: NOW } },
    snoozed: snoozedTabs([
      {
        url: `https://acme.example/${"minutes/every-meeting/".repeat(9)}`,
        title: "Minutes of the meeting about the retry budget ".repeat(6),
        hours: 70,
      },
    ]),
    shows: "Coming back",
  },
  empty: { windows: [[current]], closed: [], shows: current.title! },
  many: {
    windows: everyday,
    closed: closedTabs(
      Array.from({ length: 10_000 }, (_, at) => ({
        url: `https://acme.example/articles/${at}`,
        title: `Old article ${at}`,
      })),
    ),
    snoozed: snoozedTabs(
      Array.from({ length: 5 }, (_, at) => ({
        url: `https://acme.example/later/${at}`,
        title: `Snoozed article ${at}`,
        hours: at + 1,
      })),
    ),
    type: "article",
    shows: "Closed",
  },
  failed: { windows: everyday, closed: [], unreadable: true, shows: "Try again" },
  closed: { windows: everyday, closed: closedTabs(old), press: ["Closed tabs"], shows: "Reopen" },
  "closed-cleared": {
    windows: everyday,
    closed: closedTabs(old),
    press: ["Closed tabs", "Clear all"],
    shows: "4 closed tabs cleared.",
  },
  pinned: { ...usual, closed: closedTabs(old), press: ["Pin"], shows: "Always pin this site" },
  reopened: {
    windows: everyday,
    closed: closedTabs(old),
    press: ["Closed tabs", "Connection pool limits"],
    shows: "is open again.",
  },
  rules: { windows: everyday, closed: closedTabs(old), rules: everydayRules, shows: "Tab order" },
  "rule-editor": {
    windows: everyday,
    closed: closedTabs(old),
    rules: editedRules,
    at: "rule=reviews",
    shows: "Idempotency keys",
  },
  "rule-new": {
    windows: everyday,
    closed: closedTabs(old),
    rules: everydayRules,
    press: ["New tab rule"],
    shows: "Start from a tab",
  },
  "rule-pin": {
    windows: everyday,
    closed: closedTabs(old),
    rules: everydayRules,
    at: "rule=calendar",
    shows: "Pinned tabs come first",
  },
  "settings-closing": settings("pane=closing", "Nothing closes until"),
  "settings-closing-off": {
    ...settings("pane=closing", "Close duplicates"),
    rules: { ...everydayRules, closesUnused: false },
  },
  "settings-closing-explain": {
    ...settings("pane=closing", "Chrome will ask about all your websites"),
    press: ["Allow"],
  },
  "settings-snooze": settings("pane=snooze", "How the grid will look"),
  "settings-data": settings("pane=more", "Rules and settings"),
  "profiles-working": helper(
    { helper: "here", version: "2.0.0", can: ["search"], others: otherProfiles },
    "Matches this Layby",
  ),
  "profiles-missing": helper({ helper: "not-installed", others: [] }, "Install it once"),
  "profiles-old": helper(
    { helper: "here", version: "1.0.0", others: otherProfiles },
    "Update it to search other profiles",
  ),
  "profiles-silent": helper({ helper: "stopped", others: [] }, "Layby can’t reach the helper"),
  "links-helper": settings("links", "First, install the helper"),
  "links-on": {
    ...settings("pane=links", "New link rule", { helper: "here", others: otherProfiles }),
    rules: withLinkRules,
    linksOn: true,
  },
  "links-helper-lost": {
    ...settings("pane=links", "The helper isn’t answering.", { helper: "stopped", others: [] }),
    rules: withLinkRules,
    linksOn: true,
  },
  "rules-empty": { windows: everyday, closed: [], rules: newShared(), shows: "Tab order" },
  "rules-long": {
    windows: everyday,
    closed: closedTabs(old),
    rules: longRules,
    shows: "Tab order",
  },
};

function pressInTurn([label, ...rest]: string[]): void {
  if (label === undefined) return;
  const look = () => {
    const button = [...document.querySelectorAll("button")].find((each) =>
      (each.getAttribute("aria-label") ?? each.textContent).startsWith(label),
    );
    if (!button) return;
    watcher.disconnect();
    button.click();
    pressInTurn(rest);
  };
  const watcher = new MutationObserver(look);
  watcher.observe(document.body, { subtree: true, childList: true });
  look();
}

// Here, so that the page which plays a scene needs to know nothing about buttons.
pressInTurn(scenes[location.pathname.split("/")[1] ?? ""]?.press ?? []);
