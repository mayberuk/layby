import { limitFor, type Outcome, type Shared } from "@layby/shared";
import { isOwnPage } from "../chrome/pages";
import type { LiveTab } from "../chrome/tabs";
import type { OpenTab } from "./saved-tab";

const DUPLICATE_LIMIT = 60 * 60_000;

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
  live: Pick<LiveTab, "tabId" | "url" | "pendingUrl">[],
): Set<string> {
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

export function closingReason(
  tab: OpenTab,
  shared: Shared,
  outcome: Outcome,
  isDuplicate: boolean,
): Reason | null {
  if (tab.sending || isOwnPage(tab.url)) return null;
  const limit = limitFor({ outcome }, shared);
  if (
    shared.closesDuplicates !== false &&
    isDuplicate &&
    !tab.active &&
    !tab.audible &&
    (limit === null || DUPLICATE_LIMIT < limit)
  ) {
    return { kind: "duplicate", automatic: true };
  }
  return limit === null ? null : { kind: "unused", ms: limit };
}

export const closingLimit = (why: Reason) => (why.kind === "duplicate" ? DUPLICATE_LIMIT : why.ms);
