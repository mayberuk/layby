import { goToTab, liveTabs, openInFront } from "../chrome/tabs";
import type { Feature } from "../tabs/feature";
import type { Keeper } from "../tabs/keeper";
import type { OpenTab } from "../tabs/saved-tab";

export function isWebAddress(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol } = new URL(url);
  return protocol === "http:" || protocol === "https:";
}

function received({ arrival: _, ...tab }: OpenTab): OpenTab {
  return { ...tab, fromApp: true };
}

export async function receivePage(keeper: Keeper, url: string): Promise<"done" | "refused"> {
  if (!isWebAddress(url)) return "refused";
  try {
    const existing = (await liveTabs()).find((tab) => tab.url === url);
    const tabId = existing ? existing.tabId : await openInFront(url);
    if (existing) await goToTab(tabId);

    const { saved } = await keeper.sync();
    const tab = saved.find((each) => each.tabId === tabId && each.url === url);
    if (!tab) return "refused";
    await keeper.store.write({ put: [received(tab)] });
    const { live } = await keeper.sync();
    return live.some((each) => each.tabId === tabId && each.url === url) ? "done" : "refused";
  } catch {
    return "refused";
  }
}

export const arrivingFeature: Feature = {
  name: "arriving",
  async round({ keeper, saved, live }) {
    const { profiles, store } = keeper;
    if (!profiles) return false;
    const expected = profiles.expected();
    if (expected.length === 0) return false;
    const byId = new Map(live.map((tab) => [tab.tabId, tab]));
    let changed = false;
    for (const { requestId, url } of expected) {
      const tab = saved.find((each) => {
        const shown = byId.get(each.tabId);
        if (!shown) return false;
        return (
          each.url === url ||
          shown.url === url ||
          shown.pendingUrl === url ||
          each.arrival?.asked === url
        );
      });
      if (!tab) continue;
      await store.write({ put: [received(tab)] });
      profiles.answer(requestId, "done");
      changed = true;
    }
    return changed;
  },
};
