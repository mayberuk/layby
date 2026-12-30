import type { FoundTab } from "@layby/shared/protocol";
import { now } from "../chrome/clock";
import { loadSettings } from "../chrome/settings";
import { goToTab } from "../chrome/tabs";
import { byLastUsed, find } from "../features/search/search";
import type { Keeper } from "../tabs/keeper";

// The limits of the helper's `found` message.
const MOST = 20;
const TITLE = 500;
const ADDRESS = 4000;

const isFindable = async () => (await loadSettings(now())).findable !== false;

/** This profile's open tabs that another profile's search matches. Only inside `inTurn`. */
export async function findHere(keeper: Keeper, query: string): Promise<FoundTab[]> {
  if (!(await isFindable())) return [];
  const { saved, live } = await keeper.sync();
  const open = new Set(live.map((tab) => tab.tabId));
  return find(
    saved.filter((tab) => open.has(tab.tabId)),
    query,
  )
    .toSorted(byLastUsed)
    .slice(0, MOST)
    .map(({ tabId, title, url }) => ({
      tab: tabId,
      title: title.slice(0, TITLE),
      url: url.slice(0, ADDRESS),
    }));
}

export async function showHere(tabId: number): Promise<"done" | "refused"> {
  try {
    if (!(await isFindable())) return "refused";
    await goToTab(tabId);
    return "done";
  } catch {
    return "refused";
  }
}
