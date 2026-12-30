import {
  closesAt,
  FIRST_WEEK,
  overdueAt,
  readRules,
  type Rules,
  sayShortly,
  type Shared,
  type Timed,
  type Watch,
} from "@layby/shared";
import { closingLimit, closingReason } from "../../tabs/closing";
import type { OpenTab, SnoozedTab } from "../../tabs/saved-tab";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const SOON = 10 * HOUR;

export type SectionsInput = {
  open: OpenTab[];
  snoozed: SnoozedTab[];
  duplicates: ReadonlySet<string>;
  shared: Shared;
  linksOn?: boolean;
  watch: Watch;
  installedAt: number;
  currentTabId: number | null;
  now: number;
};

export type Section = {
  title: "Just back" | "Coming back" | "Closes today" | "Closes tomorrow" | "Later" | "Open tabs";
  rows: { tab: OpenTab | SnoozedTab; value: string; soon: boolean; dormant: boolean }[];
};

export function timeLeft(ms: number): string {
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))} min`;
  if (ms < 36 * HOUR) return `${Math.round(ms / HOUR)} h`;
  return `${Math.round(ms / DAY)} days`;
}

/** In the largest unit that gives a whole number. */
function span(ms: number): string {
  const units = [
    ["week", 7 * DAY],
    ["day", DAY],
    ["hour", HOUR],
  ] as const;
  const [unit, size] = units.find(([, length]) => ms % length === 0) ?? ["minute", MINUTE];
  const count = Math.round(ms / size);
  return `${count} ${unit}${count === 1 ? "" : "s"}`;
}

function reasonFor(tab: OpenTab, rules: Rules, { shared, duplicates }: SectionsInput) {
  return closingReason(tab, shared, rules.settle(tab), duplicates.has(tab.key));
}

function closingIsOff(shared: Shared): boolean {
  return shared.closesUnused === false && shared.closesDuplicates === false;
}

const timed = (tab: OpenTab): Timed => ({
  lastUsed: tab.lastUsed,
  pinned: tab.pinned,
  kept: tab.kept,
  inUse: tab.active || tab.audible,
});

// Counted on UTC dates, which have no clock changes.
function calendarDays(from: number, to: number): number {
  const start = (time: number) => {
    const date = new Date(time);
    return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  };
  return (start(to) - start(from)) / DAY;
}

/** The headings of the popup's list, without the current tab and without empty ones. */
export function sections(input: SectionsInput): Section[] {
  const { shared, watch, installedAt, now } = input;
  const rules = readRules(shared, input.linksOn);
  const others = input.open.filter((tab) => tab.tabId !== input.currentTabId);

  const back = others
    .filter((tab) => tab.backAt !== null)
    .toSorted((a, b) => b.backAt! - a.backAt!)
    .map((tab) => ({ tab, value: "Snoozed until now", soon: false, dormant: tab.dormant }));

  const coming = input.snoozed
    .toSorted((a, b) => a.until - b.until)
    .map((tab) => ({
      tab,
      value: sayShortly(new Date(tab.until), new Date(now)),
      soon: false,
      dormant: false,
    }));

  const closing = others
    .filter((tab) => tab.backAt === null)
    .map((tab) => {
      const why = reasonFor(tab, rules, input);
      const limit = why && closingLimit(why);
      const due = closesAt(timed(tab), limit, watch, installedAt, now);
      const at = due === null ? null : Math.max(due, tab.notBefore ?? 0);
      const value = tab.pinned
        ? "Pinned"
        : tab.kept
          ? "Kept"
          : at === null
            ? "No limit"
            : timeLeft(at - now);
      return {
        at,
        row: { tab, value, soon: at !== null && at - now < SOON, dormant: tab.dormant },
      };
    })
    .toSorted((a, b) => (a.at ?? Number.MAX_VALUE) - (b.at ?? Number.MAX_VALUE));

  const closingOn = (from: number, to: number) =>
    closing
      .filter(({ at }) => {
        const days = at === null ? Number.MAX_VALUE : calendarDays(now, at);
        return days >= from && days <= to;
      })
      .map(({ row }) => row);

  const all: Section[] = [
    { title: "Just back", rows: back },
    { title: "Coming back", rows: coming },
    { title: "Closes today", rows: closingOn(-Number.MAX_VALUE, 0) },
    { title: "Closes tomorrow", rows: closingOn(1, 1) },
    { title: closingIsOff(shared) ? "Open tabs" : "Later", rows: closingOn(2, Number.MAX_VALUE) },
  ];
  return all.filter(({ rows }) => rows.length > 0);
}

/** The tabs that would be closed by now if the first week were over. Null once it is. */
export function wouldHaveClosed(
  input: SectionsInput,
): { starts: number; tabs: { tab: OpenTab; why: string }[] } | null {
  const starts = input.installedAt + FIRST_WEEK;
  if (input.now >= starts || closingIsOff(input.shared)) return null;
  const rules = readRules(input.shared, input.linksOn);
  const tabs = input.open
    .flatMap((tab) => {
      const why = reasonFor(tab, rules, input);
      const time = timed(tab);
      if (!why || time.inUse) return [];
      const limit = closingLimit(why);
      const due = overdueAt(time, limit);
      if (due === null || Math.max(due, tab.notBefore ?? 0) > input.now) return [];
      return [
        {
          tab,
          due,
          why:
            why.kind === "duplicate" ? "Same address as another tab" : `Unused for ${span(limit)}`,
        },
      ];
    })
    .toSorted((a, b) => a.due - b.due);
  return { starts, tabs: tabs.map(({ tab, why }) => ({ tab, why })) };
}

/**
 * What the popup says under the current tab's title, which rule its link opens, and the site
 * "Always pin this site" would name. That is null when a rule pins the tab or it has no host.
 */
export function describeCurrent(
  tab: OpenTab,
  shared: Shared,
  linksOn?: boolean,
  isDuplicate = false,
): { line: string; rule: string | null; site: string | null } {
  const rules = readRules(shared, linksOn);
  const outcome = rules.settle(tab);
  const why = closingReason(tab, shared, outcome, isDuplicate);
  const limit = why && closingLimit(why);
  const where = tab.group?.title || (tab.pinned ? "Pinned" : "");
  const stays = tab.pinned || tab.kept || limit === null;
  const then = stays ? "stays open" : `closes after ${span(limit)} unused`;
  const line = where ? `${where}, ${then}` : then.charAt(0).toUpperCase() + then.slice(1);
  return {
    line,
    rule: outcome.matched[0] ?? null,
    site: outcome.pin ? null : hostOf(tab.url),
  };
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}
