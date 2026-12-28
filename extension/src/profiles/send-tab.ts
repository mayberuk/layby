import type { Result } from "@layby/shared/protocol";
import { now } from "../chrome/clock";
import { closeTabs } from "../tabs/close";
import type { Keeper } from "../tabs/keeper";
import { UNNAMED } from "./profiles";
import { isWebAddress } from "./receive";

export type Sent = "moved" | "changed" | "gone" | "no-helper" | Exclude<Result, "done">;

/**
 * Call outside inTurn. The helper can take a minute to start the other profile.
 * Pass `decided`, the address the decision was about, when the person could have left it since.
 */
export async function sendTab(
  keeper: Keeper,
  key: string,
  to: string,
  decided?: string,
): Promise<Sent> {
  const { store, profiles, sending } = keeper;
  const start = await keeper.inTurn(async () => {
    const { saved, live } = await keeper.sync();
    const tab = saved.find((each) => each.key === key);
    const shown = live.find((each) => each.tabId === tab?.tabId);
    if (!tab || !shown) return "gone";
    if (sending.has(key) || tab.url !== shown.url || !isWebAddress(tab.url)) return "changed";
    if (decided !== undefined && tab.url !== decided) return "changed";

    const at = now();
    await store.write({ put: [{ ...tab, sending: { to, at } }] });
    sending.add(key);
    return { url: tab.url, tabId: tab.tabId, at };
  });
  if (typeof start === "string") return start;

  const { url, tabId, at } = start;
  const name = profiles?.view().others.find((other) => other.id === to)?.name ?? UNNAMED;
  const result = (await profiles?.open(to, url)) ?? "no-helper";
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
        (_, shown) => shown.tabId === tabId && shown.url === url,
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
