import { closesAt, LATE, limitFor, overdueAt } from "@layby/shared";
import { isOwnPage } from "../../chrome/pages";
import type { LiveTab } from "../../chrome/tabs";
import type { MayClose } from "../../tabs/close";
import type { Round } from "../../tabs/feature";
import type { OpenTab } from "../../tabs/saved-tab";

type Limits = Pick<Round, "settings" | "rules">;
type Given = Limits & Pick<Round, "watch">;

function limitOf(tab: OpenTab, { settings, rules }: Limits): number | null {
  if (tab.sending || tab.active || tab.audible || isOwnPage(tab.url)) return null;
  return limitFor({ outcome: rules.settle(tab) }, settings.shared);
}

/** When a tab closes, and for how long it will have been unused. Null while nothing would close it. */
export function closingOf(
  tab: OpenTab,
  given: Given,
  now: number,
): { at: number; limit: number } | null {
  const { settings, watch } = given;
  const limit = limitOf(tab, given);
  const at = closesAt({ ...tab, inUse: false }, limit, watch, settings.installedAt, now);
  if (limit === null || at === null) return null;
  return { at: Math.max(at, tab.notBefore ?? 0), limit };
}

/**
 * The limit a tab waiting for an answer is still past, or null once it needs no answer. The waits
 * after waking or an edit don't count, because they only hold back closing without an answer.
 */
export function waitingLimit(tab: OpenTab, given: Limits, now: number): number | null {
  if (tab.waiting?.url !== tab.url) return null;
  const limit = limitOf(tab, given);
  const due = overdueAt({ ...tab, inUse: false }, limit);
  return due !== null && due <= now ? limit : null;
}

const isInUse = (live: LiveTab) => live.pinned || live.active || live.audible;

/** Looks at the tab as Chrome shows it at the moment of closing. */
export function mayCloseUnused(round: Round): MayClose {
  return (tab, live, _all, now) => {
    if (isInUse(live)) return false;
    // The computer slept since the round began, and overdue tabs wait after that.
    if (now - round.now > LATE) return false;
    const closing = closingOf(tab, round, now);
    return closing !== null && closing.at <= now;
  };
}

/** For a tab the person chose to close. */
export function mayCloseWaiting(given: Limits): MayClose {
  return (tab, live, _all, now) => !isInUse(live) && waitingLimit(tab, given, now) !== null;
}
