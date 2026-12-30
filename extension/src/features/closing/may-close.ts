import { closesAt, LATE, limitFor, overdueAt } from "@layby/shared";
import { isOwnPage } from "../../chrome/pages";
import type { LiveTab } from "../../chrome/tabs";
import type { MayClose } from "../../tabs/close";
import type { Round } from "../../tabs/feature";
import type { OpenTab } from "../../tabs/saved-tab";

const DUPLICATE_LIMIT = 60 * 60_000;

type Limits = Pick<Round, "settings" | "rules">;
type Given = Limits & Pick<Round, "watch">;
export type Reason = { kind: "unused"; ms: number } | { kind: "duplicate"; automatic: true };

function isNewer(tab: OpenTab, other: OpenTab): boolean {
  return (
    (Number(tab.active || tab.audible) - Number(other.active || other.audible) ||
      tab.lastUsed - other.lastUsed ||
      other.tabId - tab.tabId) > 0
  );
}

export function duplicateKeys(
  saved: OpenTab[],
  live: LiveTab[],
  { settings }: Limits,
): Set<string> {
  if (settings.shared.closesDuplicates === false) return new Set();
  const stable = new Map(
    live
      .filter(({ url, pendingUrl }) => url && (pendingUrl ?? url) === url)
      .map(({ tabId, url }) => [tabId, url]),
  );
  const copies = saved.filter(
    (tab) => !tab.askedForCopy && !tab.sending && stable.get(tab.tabId) === tab.url,
  );
  const newest = new Map<string, OpenTab>();
  for (const tab of copies) {
    const other = newest.get(tab.url);
    if (!other || isNewer(tab, other)) newest.set(tab.url, tab);
  }
  return new Set(copies.filter((tab) => newest.get(tab.url) !== tab).map((tab) => tab.key));
}

function reasonOf(
  tab: OpenTab,
  { settings, rules }: Limits,
  duplicates: Set<string>,
): Reason | null {
  if (tab.sending || tab.active || tab.audible || isOwnPage(tab.url)) return null;
  const limit = limitFor({ outcome: rules.settle(tab) }, settings.shared);
  if (duplicates.has(tab.key) && (limit === null || DUPLICATE_LIMIT < limit)) {
    return { kind: "duplicate", automatic: true };
  }
  return limit === null ? null : { kind: "unused", ms: limit };
}

const limitOf = (why: Reason) => (why.kind === "duplicate" ? DUPLICATE_LIMIT : why.ms);

export function closingOf(
  tab: OpenTab,
  given: Given,
  now: number,
  duplicates = new Set<string>(),
): { at: number; why: Reason } | null {
  const why = reasonOf(tab, given, duplicates);
  if (!why) return null;
  const { settings, watch } = given;
  const at = closesAt({ ...tab, inUse: false }, limitOf(why), watch, settings.installedAt, now);
  return at === null ? null : { at: Math.max(at, tab.notBefore ?? 0), why };
}

/** After a person answers, the waits after waking or an edit no longer apply. */
export function waitingReason(
  tab: OpenTab,
  given: Limits,
  now: number,
  duplicates: Set<string>,
): Reason | null {
  if (tab.waiting?.url !== tab.url) return null;
  const why = reasonOf(tab, given, duplicates);
  const due = why && overdueAt({ ...tab, inUse: false }, limitOf(why));
  return due !== null && due <= now ? why : null;
}

const isInUse = (live: LiveTab) => live.pinned || live.active || live.audible;

export function mayCloseUnused(round: Round, reasons: ReadonlyMap<string, Reason>): MayClose {
  return (tab, live, all, now, saved) => {
    if (isInUse(live)) return false;
    // The computer slept since the round began, and overdue tabs wait after that.
    if (now - round.now > LATE) return false;
    const why = reasons.get(tab.key);
    const duplicates =
      why?.kind === "duplicate" ? duplicateKeys(saved, all, round) : new Set<string>();
    const closing = closingOf(tab, round, now, duplicates);
    return closing !== null && closing.at <= now && closing.why.kind === why?.kind;
  };
}

export function mayCloseWaiting(given: Limits, reasons: ReadonlyMap<string, Reason>): MayClose {
  return (tab, live, all, now, saved) => {
    if (isInUse(live)) return false;
    const why = reasons.get(tab.key);
    const duplicates =
      why?.kind === "duplicate" ? duplicateKeys(saved, all, given) : new Set<string>();
    return why !== undefined && waitingReason(tab, given, now, duplicates)?.kind === why.kind;
  };
}
