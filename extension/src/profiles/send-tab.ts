import type { Result } from "@layby/shared/protocol";
import { now } from "../chrome/clock";
import type { LiveTab } from "../chrome/tabs";
import { closeTabs } from "../tabs/close";
import type { Keeper } from "../tabs/keeper";
import { UNNAMED } from "./profiles";
import { isWebAddress } from "./receive";

export type Sent = "moved" | "changed" | "gone" | "no-helper" | Exclude<Result, "done">;

/** `decided` is the address the decision was about, and `asked` the one that was clicked. */
export type DecidedLink = { decided: string; asked: string };

// Chrome keeps the old address until the new page starts.
const isLeaving = ({ url, pendingUrl }: LiveTab) => (pendingUrl ?? url) !== url;

/**
 * Call outside inTurn. The helper can take a minute to start the other profile.
 * With a `link`, the tab is sent only while it's still at the address that was decided about.
 */
export async function sendTab(
  keeper: Keeper,
  key: string,
  to: string,
  link?: DecidedLink,
): Promise<Sent> {
  const { store, profiles, sending } = keeper;
  const start = await keeper.inTurn(async () => {
    const { saved, live } = await keeper.sync();
    const tab = saved.find((each) => each.key === key);
    const shown = live.find((each) => each.tabId === tab?.tabId);
    if (!tab || !shown) return "gone";
    if (sending.has(key) || tab.url !== shown.url || !isWebAddress(tab.url)) return "changed";
    if (isLeaving(shown) || (link && tab.url !== link.decided)) return "changed";

    const at = now();
    await store.write({ put: [{ ...tab, sending: { to, at } }] });
    sending.add(key);
    return { url: tab.url, tabId: tab.tabId, at };
  });
  if (typeof start === "string") return start;

  const { url, tabId, at } = start;
  const name = profiles?.view().others.find((other) => other.id === to)?.name ?? UNNAMED;
  // Not the page it led to, which may be this profile's sign-in page.
  const address = link && isWebAddress(link.asked) ? link.asked : url;
  const result = (await profiles?.open(to, address)) ?? "no-helper";
  return keeper.inTurn(async () => {
    try {
      if (result !== "done") return result;
      const { saved, live } = await keeper.sync();
      const tab = saved.find((each) => each.key === key);
      if (!tab || !live.some((each) => each.tabId === tab.tabId)) return "gone";
      if (tab.tabId !== tabId || tab.url !== url || tab.sending?.at !== at || tab.sending.to !== to)
        return "changed";

      const why = { kind: "moved", to, name } as const;
      const { closing } = await closeTabs(
        keeper,
        [{ key, leaving: { to: "closed", why, closedAt: now() } }],
        (_, shown) => shown.tabId === tabId && shown.url === url && !isLeaving(shown),
      );
      return closing.includes(key) ? "moved" : "changed";
    } finally {
      // Before the save, so that the next comparison clears the mark if this one can't.
      sending.delete(key);
      const [tab] = await store.get([key]);
      if (tab?.state === "open" && tab.sending?.at === at && tab.sending.to === to) {
        delete tab.sending;
        await store.write({ put: [tab] });
      }
    }
  });
}
