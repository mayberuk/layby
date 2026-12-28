import { closesAt, LATE, limitFor } from "@layby/shared";
import { isOwnPage } from "../../chrome/pages";
import type { MayClose } from "../../tabs/close";
import type { Round } from "../../tabs/feature";
import type { OpenTab } from "../../tabs/saved-tab";

type Given = Pick<Round, "settings" | "rules" | "watch">;

/** When a tab closes, and for how long it will have been unused. Null while nothing would close it. */
export function closingOf(
  tab: OpenTab,
  { settings, rules, watch }: Given,
  now: number,
): { at: number; limit: number } | null {
  if (tab.sending || tab.active || tab.audible || isOwnPage(tab.url)) return null;
  const limit = limitFor({ outcome: rules.settle(tab) }, settings.shared);
  const at = closesAt({ ...tab, inUse: false }, limit, watch, settings.installedAt, now);
  if (limit === null || at === null) return null;
  return { at: Math.max(at, tab.notBefore ?? 0), limit };
}

/** Looks at the tab as Chrome shows it at the moment of closing. */
export function mayCloseUnused(round: Round): MayClose {
  return (tab, live, _all, now) => {
    if (live.pinned || live.active || live.audible) return false;
    // The computer slept since the round began, and overdue tabs wait after that.
    if (now - round.now > LATE) return false;
    const closing = closingOf(tab, round, now);
    return closing !== null && closing.at <= now;
  };
}
