import type { Reason } from "@layby/shared/protocol";
import { now } from "../chrome/clock";
import { goToTab, type LiveTab, openInFront, openTab } from "../chrome/tabs";
import type { Feature } from "../tabs/feature";
import type { Keeper } from "../tabs/keeper";
import type { OpenTab } from "../tabs/saved-tab";

export function isWebAddress(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol } = new URL(url);
  return protocol === "http:" || protocol === "https:";
}

function withoutArrival(tab: OpenTab): OpenTab {
  const { arrival: _, ...rest } = tab;
  return rest;
}

function received(tab: OpenTab, url: string, reason: Reason): OpenTab {
  const rest = withoutArrival(tab);
  if (reason === "move") return { ...rest, lastUsed: now() };
  const arrived = { ...rest, fromApp: true };
  return reason === "card" ? { ...arrived, question: { kind: "moved", url, at: now() } } : arrived;
}

/** Two profiles can send each other the same page, and both would close it if this one counted. */
const isGoing = (tab: OpenTab) => !!(tab.sending || tab.leaving);

export async function receivePage(
  keeper: Keeper,
  url: string,
  reason: Reason,
): Promise<"done" | "refused"> {
  if (!isWebAddress(url)) return "refused";
  try {
    const before = await keeper.sync();
    const going = new Set(before.saved.filter(isGoing).map((tab) => tab.tabId));
    const existing = before.live.find((tab) => tab.url === url && !going.has(tab.tabId));
    const isBehind = reason === "move";
    const openNew = () => (isBehind ? openTab({ url }) : openInFront(url));
    const tabId = existing ? existing.tabId : await openNew();
    if (existing && !isBehind) await goToTab(tabId);

    // By id alone, because the page may already have led to another address, such as a sign-in.
    const { saved } = await keeper.sync();
    const tab = saved.find((each) => each.tabId === tabId);
    if (!tab) return "refused";
    await keeper.store.write({ put: [received(tab, url, reason)] });
    const { live } = await keeper.sync();
    return live.some((each) => each.tabId === tabId) ? "done" : "refused";
  } catch {
    return "refused";
  }
}

/** Prefers the tab the browser opened for this address to one that already had it. */
function tabFor(url: string, saved: OpenTab[], live: Map<number, LiveTab>): OpenTab | undefined {
  function rank(tab: OpenTab): number {
    const shown = live.get(tab.tabId);
    if (!shown) return 0;
    if (tab.arrival?.asked === url) return 3;
    // No higher, so that one restored from before a restart can't outrank the tab just opened.
    if (shown.pendingUrl === url || tab.clicked === url) return 2;
    return tab.url === url || shown.url === url ? 1 : 0;
  }
  return saved
    .filter((tab) => rank(tab) > 0)
    .toSorted((a, b) => rank(b) - rank(a) || b.openedAt - a.openedAt)[0];
}

export const arrivingFeature: Feature = {
  name: "arriving",
  async round({ keeper, saved, live }) {
    const { profiles, store, arrived } = keeper;
    if (!profiles) return false;
    let changed = false;
    for (const tab of saved) {
      const earlier = arrived.get(tab.tabId);
      if (!earlier?.mayStart || !tab.arrival) continue;
      await store.write({ put: [withoutArrival(tab)] });
      earlier.mayStart = false;
      changed = true;
    }

    const byId = new Map(live.map((tab) => [tab.tabId, tab]));
    for (const { requestId, url, reason } of profiles.expected()) {
      // The helper repeats a request when its answer was lost, and the same tab still answers it.
      const free = saved.filter((tab) => {
        const earlier = arrived.get(tab.tabId);
        return !isGoing(tab) && (!earlier || earlier.requestId === requestId);
      });
      const tab = tabFor(url, free, byId);
      if (!tab) continue;
      await store.write({ put: [received(tab, url, reason)] });
      arrived.set(tab.tabId, { requestId, mayStart: !tab.arrival });
      profiles.answer(requestId, "done");
      changed = true;
    }
    return changed;
  },
};
