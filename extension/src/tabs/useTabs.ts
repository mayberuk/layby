import { useSyncExternalStore } from "react";
import { createLiveTabs } from "./live-tabs";
import type { ClosedTab, OpenTab, SnoozedTab } from "./saved-tab";

export type TabsView =
  | { status: "loading" }
  | { status: "failed"; retry: () => void }
  | {
      status: "ready";
      open: OpenTab[];
      duplicates: ReadonlySet<string>;
      closedCount: number;
      /** Soonest first. */
      snoozed: SnoozedTab[];
      currentTabId: number | null;
    };

const live = createLiveTabs();

export function useTabs(): TabsView {
  return useSyncExternalStore(live.subscribe, live.view);
}

/** Newest first, and null until read. When `optional`, the view doesn't fail if it can't be. */
export function useClosedTabs(wanted: boolean, { optional = false } = {}): ClosedTab[] | null {
  const keep = optional ? live.subscribeOptionalClosed : live.subscribeClosed;
  const subscribe = wanted ? keep : live.subscribe;
  const closed = useSyncExternalStore(subscribe, live.closed);
  return wanted ? closed : null;
}
