import { closesAt, LATE, overdueAt } from "@layby/shared";
import type { LiveTab } from "../../chrome/tabs";
import type { MayClose } from "../../tabs/close";
import { closingLimit, closingReason, duplicateKeys, type Reason } from "../../tabs/closing";
import type { Round } from "../../tabs/feature";
import type { OpenTab } from "../../tabs/saved-tab";

type Limits = Pick<Round, "settings" | "rules">;
type Given = Limits & Pick<Round, "watch">;

function reasonOf(
  tab: OpenTab,
  { settings, rules }: Limits,
  duplicates: ReadonlySet<string>,
): Reason | null {
  if (tab.active || tab.audible) return null;
  return closingReason(tab, settings.shared, rules.settle(tab), duplicates.has(tab.key));
}

export function closingOf(
  tab: OpenTab,
  given: Given,
  now: number,
  duplicates = new Set<string>(),
): { at: number; why: Reason } | null {
  const why = reasonOf(tab, given, duplicates);
  if (!why) return null;
  const { settings, watch } = given;
  const at = closesAt(
    { ...tab, inUse: false },
    closingLimit(why),
    watch,
    settings.installedAt,
    now,
  );
  return at === null ? null : { at: Math.max(at, tab.notBefore ?? 0), why };
}

/** After a person answers, the waits after waking or an edit no longer apply. */
export function waitingReason(
  tab: OpenTab,
  given: Limits,
  now: number,
  duplicates: ReadonlySet<string>,
): Reason | null {
  if (tab.waiting?.url !== tab.url) return null;
  const why = reasonOf(tab, given, duplicates);
  const due = why && overdueAt({ ...tab, inUse: false }, closingLimit(why));
  return due !== null && due <= now ? why : null;
}

const isInUse = (live: LiveTab) => live.pinned || live.active || live.audible;

export function mayCloseUnused(round: Round, reasons: ReadonlyMap<string, Reason>): MayClose {
  return (tab, live, all, now, saved) => {
    if (isInUse(live)) return false;
    // The computer slept since the round began, and overdue tabs wait after that.
    if (now - round.now > LATE) return false;
    const why = reasons.get(tab.key);
    const duplicates = why?.kind === "duplicate" ? duplicateKeys(saved, all) : new Set<string>();
    const closing = closingOf(tab, round, now, duplicates);
    return closing !== null && closing.at <= now && closing.why.kind === why?.kind;
  };
}

export function mayCloseWaiting(given: Limits, reasons: ReadonlyMap<string, Reason>): MayClose {
  return (tab, live, all, now, saved) => {
    if (isInUse(live)) return false;
    const why = reasons.get(tab.key);
    const duplicates = why?.kind === "duplicate" ? duplicateKeys(saved, all) : new Set<string>();
    return why !== undefined && waitingReason(tab, given, now, duplicates)?.kind === why.kind;
  };
}
