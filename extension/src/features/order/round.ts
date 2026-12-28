import { applyEdit, type Rules, type Shared } from "@layby/shared";
import { forgetDrag, unfinishedDrag } from "../../chrome/session";
import { arrange } from "../../tabs/arrange";
import type { Feature, Round } from "../../tabs/feature";
import type { OpenTab } from "../../tabs/saved-tab";
import { saveShared } from "../../tabs/shared";
import { orderAfterDrag } from "./after-drag";
import { blocksOf, byWindow, lineUp } from "./line-up";

type Drag = { groupId: number; id: string; bar: string[] };

/** From left to right, so that each one finds its left neighbour already in place. */
function dragsIn(tabs: OpenTab[], shared: Shared, rules: Rules, groupIds: number[]): Drag[] {
  if (groupIds.length === 0) return [];
  return byWindow(tabs).flatMap((window) => {
    const known = blocksOf(window, shared, rules).flatMap(({ groupId, id }) =>
      id === null ? [] : { groupId, id },
    );
    return known.flatMap((block) => {
      const { groupId, id } = block;
      if (groupId === null || !groupIds.includes(groupId)) return [];
      // A second group with the same name isn't the one that was dragged.
      const bar = known
        .filter((other) => other === block || other.id !== id)
        .map((each) => each.id);
      // A group taken to a window of its own is beside nothing, which says nothing of the order.
      return bar.length > 1 ? { groupId, id, bar } : [];
    });
  });
}

async function round({ keeper, saved, settings, rules, now }: Round): Promise<boolean> {
  const before = settings.shared;
  const dragged = await unfinishedDrag();
  // Read again, because a drag noticed since this round's comparison isn't in `saved`.
  const tabs = dragged.length > 0 ? await keeper.store.open() : saved;
  const order = dragsIn(tabs, before, rules, dragged).reduce(
    (latest, { id, bar }) => orderAfterDrag(latest, id, bar),
    before.order,
  );
  const shared = order === before.order ? before : applyEdit(before, { type: "order", order }, now);
  const isFollowing = shared !== before;
  if (isFollowing) await saveShared(keeper, shared, null, now);
  // Used once: read again after the bar or the order has changed, it would rewrite the order.
  if (dragged.length > 0) await forgetDrag();
  const isArranged = await arrange(keeper, lineUp(tabs, shared, rules));
  return isFollowing || isArranged;
}

/** Keeps the tab bar in the saved order, and the saved order as the person drags the groups. */
export const orderFeature: Feature = {
  name: "order",
  round,
};
