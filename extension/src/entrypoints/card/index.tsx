// WXT's own helper, which only marks this file as a script injected on demand. It calls no Chrome.
// oxlint-disable-next-line no-restricted-imports
import { defineUnlistedScript } from "wxt/utils/define-unlisted-script";
import { onCard } from "../../chrome/card";
import { cantOpen } from "../../features/questions/card-state";
import type { Card } from "../../tabs/messages";
import { mountCard } from "./mount";

function withPageStatus(card: Card): Card {
  if (card.kind !== "wrong" || card.stays) return card;
  const [load] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  const status = load?.responseStatus ?? null;
  return { ...card, stays: cantOpen({ title: document.title, status }) };
}

export default defineUnlistedScript(() => {
  onCard((card) => {
    mountCard(withPageStatus(card));
  });
});
