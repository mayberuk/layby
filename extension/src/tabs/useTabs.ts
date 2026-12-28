import { useSyncExternalStore } from "react";
import { createLiveTabs } from "./live-tabs";
import type { ClosedTab, OpenTab, SnoozedTab } from "./saved-tab";

export type TabsView =
  | { status: "loading" }
  | { status: "failed"; retry: () => void }
  | {
      status: "ready";
      open: OpenTab[];
      closedCount: number;
      /** Soonest first. */
      snoozed: SnoozedTab[];
      currentTabId: number | null;
    };

const live = createLiveTabs();

export function useTabs(): TabsView {
  return useSyncExternalStore(live.subscribe, live.view);
}

/** Newest first, and null until read. */
export function useClosedTabs(wanted: boolean): ClosedTab[] | null {
  const subscribe = wanted ? live.subscribeClosed : live.subscribe;
  const closed = useSyncExternalStore(subscribe, live.closed);
  return wanted ? closed : null;
}
