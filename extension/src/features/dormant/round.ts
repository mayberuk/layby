import { liveTabs, placeTab, refusal } from "../../chrome/tabs";
import { arrange } from "../../tabs/arrange";
import type { Feature, Round } from "../../tabs/feature";
import type { Keeper } from "../../tabs/keeper";
import type { OpenTab, SavedTab } from "../../tabs/saved-tab";
import { asParked, park } from "./park";

/**
 * Saves that Layby put a tab in the group together with the mark that it's moving. Saved later, a
 * stop in between would leave the tab looking like one the person put there.
 */
function notingParked(keeper: Keeper, joining: number[]): Keeper {
  const { store } = keeper;
  const withMark = (tab: SavedTab): SavedTab => {
    if (tab.state !== "open" || !joining.includes(tab.tabId)) return tab;
    return tab.movedByHand || tab.pinned ? tab : asParked(tab);
  };
  return {
    ...keeper,
    store: {
      ...store,
      write: (change) => store.write({ ...change, put: change.put?.map(withMark) }),
    },
  };
}

/** Puts each tab just in front of the group it's in. */
async function takeOut(keeper: Keeper, tabs: OpenTab[]): Promise<void> {
  await keeper.store.write({ put: tabs.map((tab) => ({ ...tab, moving: true })) });
  try {
    for (const { tabId, group } of tabs) {
      const live = await liveTabs();
      const tab = live.find((each) => each.tabId === tabId);
      if (!tab?.group || tab.group.id !== group?.id) continue;
      const { windowId } = tab;
      const members = live.filter((each) => each.group?.id === group.id);
      const index = Math.min(...members.map((each) => each.index));
      try {
        await placeTab(tabId, { windowId, index, pinned: false, group: null });
      } catch (error) {
        if (refusal(error) !== "gone") throw error;
      }
    }
  } catch (error) {
    // Clears the marks, so that a move by the person from now on counts as theirs.
    await keeper.sync().catch(() => {});
    throw error;
  }
  await keeper.sync();
}

async function round({ keeper, saved, settings, rules, now }: Round): Promise<boolean> {
  const { waking, put, joining, steps } = park(saved, settings.shared, rules, now);
  if (put.length > 0) await keeper.store.write({ put });
  if (waking.length > 0) await takeOut(keeper, waking);
  const isArranged = await arrange(notingParked(keeper, joining), steps);
  return put.length > 0 || waking.length > 0 || isArranged;
}

/** Keeps the tabs nothing else decides about in one closed group for each window, until they're used. */
export const dormantFeature: Feature = { name: "dormant", round };
