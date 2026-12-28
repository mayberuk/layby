import type { ClosedTab } from "../src/tabs/saved-tab";
import type { PretendTab } from "../src/testing/pretend-chrome";

/** Tuesday 29 December 2026, 2:10 pm. */
export const NOW = new Date(2026, 11, 29, 14, 10).getTime();

const HOUR = 3_600_000;

export type Scene = {
  windows: PretendTab[][];
  closed: ClosedTab[];
  /** Typed into the search box. */
  type?: string;
  /** The popup's first read of the database fails. */
  unreadable?: boolean;
  /** Text the popup holds once it shows what the scene is for. */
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

function closedTabs(list: { url?: string; title?: string }[]): ClosedTab[] {
  return list.map(({ url = "", title = "" }, at) => ({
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
    state: "closed",
    closedAt: NOW - (at + 1) * HOUR,
    why: { kind: "person" },
  }));
}

const old = [
  tab("pgnotes.example/pools", "Connection pool limits, explained", 0),
  tab("gitlab.acme.example/pay/465", "!465 Idempotency keys", 0),
  tab("billing.example/2041", "Invoice 2041 for Bright Co", 0),
  tab("metrics.acme.example/checkout", "Checkout error rate", 0),
];

// The second window's tab is in front there, so it counts as used now.
const everyday = [[current, ...others, goBackoff], [timePackage]];

export const scenes: Record<string, Scene> = {
  tabs: { windows: everyday, closed: closedTabs(old), shows: "Recently used" },
  search: {
    windows: [[current, ...others], [timePackage]],
    closed: closedTabs([goBackoff, ...old]),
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
    shows: "Recently used",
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
    type: "article",
    shows: "Closed",
  },
  failed: { windows: everyday, closed: [], unreadable: true, shows: "Try again" },
};
