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
    const isFromApp = by === "app" && WEB.test(url);
    const isArrival = isFromApp && !!(await loadSettings(at)).linksOn;
    const arrival = isArrival ? { asked: asked ?? url, at } : undefined;
    // With links off nothing is decided, but a profile started with a link that redirects still
    // has to tell which tab it opened.
    const clicked = isFromApp && !isArrival && asked && asked !== url ? asked : undefined;
    if (!arrival && !clicked && !tab.arrival && !tab.clicked) return false;
    await keeper.store.write({ put: [{ ...tab, arrival, clicked }] });
    return !!(arrival || clicked);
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
