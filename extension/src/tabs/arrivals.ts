import { now } from "../chrome/clock";
import type { PageStart } from "../chrome/links";
import { loadSettings } from "../chrome/settings";
import type { Keeper } from "./keeper";
import type { OpenTab } from "./saved-tab";

const WEB = /^https?:/;

/** Marks or unmarks the tab a page started in. True when it saved an arrival. */
export function noteStart(keeper: Keeper, { tabId, asked, url, by }: PageStart): Promise<boolean> {
  // The same visit at another address, which the comparison saves.
  if (by === "redirect") return Promise.resolve(false);
  return keeper.inTurn(async () => {
    const { saved } = await keeper.sync();
    const tab = saved.find((each) => each.tabId === tabId);
    if (!tab) return false;
    const at = now();
    const isArrival = by === "app" && WEB.test(url) && !!(await loadSettings(at)).linksOn;
    if (isArrival) {
      await keeper.store.write({ put: [{ ...tab, arrival: { asked: asked ?? url, at } }] });
    } else if (tab.arrival) {
      await keeper.store.write({ put: [{ ...tab, arrival: undefined }] });
    }
    return isArrival;
  });
}

/** For when link handling is off, so nothing waits to be decided. Only inside `inTurn`. */
export async function dropArrivals({ store }: Keeper, saved: OpenTab[]): Promise<OpenTab[]> {
  const dropped = new Map(
    saved.filter((tab) => tab.arrival).map((tab) => [tab.key, { ...tab, arrival: undefined }]),
  );
  if (dropped.size === 0) return saved;
  await store.write({ put: [...dropped.values()] });
  return saved.map((tab) => dropped.get(tab.key) ?? tab);
}
