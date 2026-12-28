import { applyEdit, type Rules, type Shared } from "@layby/shared";
import { arrange } from "../../tabs/arrange";
import type { Feature, Round } from "../../tabs/feature";
import type { OpenTab } from "../../tabs/saved-tab";
import { saveShared } from "../../tabs/shared";
import { knownLeftOf, orderAfterDrag } from "./after-drag";
import { blocksOf, byWindow, lineUp } from "./line-up";

type Drag = { groupId: number; id: string; bar: string[] };

/**
 * What was on the left of each dragged group when the last round ended. After any feature fails,
 * the next round names the same drags again, and by then the order may have been edited.
 */
let followed = new Map<number, string | null>();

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

async function round(current: Round): Promise<boolean> {
  const { keeper, saved, settings, rules, draggedGroups, now } = current;
  const before = settings.shared;
  const order = dragsIn(saved, before, rules, draggedGroups)
    .filter(({ groupId, id, bar }) => followed.get(groupId) !== knownLeftOf(before.order, id, bar))
    .reduce((latest, { id, bar }) => orderAfterDrag(latest, id, bar), before.order);
  const shared = order === before.order ? before : applyEdit(before, { type: "order", order }, now);
  const isFollowing = shared !== before;
  if (isFollowing) await saveShared(keeper, shared, null, now);
  try {
    const isArranged = await arrange(keeper, lineUp(saved, shared, rules));
    return isFollowing || isArranged;
  } finally {
    // One dragged again meanwhile is left out, so that the next round follows it.
    const done = draggedGroups.filter((groupId) => !keeper.draggedGroups.has(groupId));
    const tabs = done.length > 0 ? await keeper.store.open().catch(() => []) : [];
    followed = new Map(
      dragsIn(tabs, shared, rules, done).map(({ groupId, id, bar }) => [
        groupId,
        knownLeftOf(shared.order, id, bar),
      ]),
    );
  }
}

/** Keeps the tab bar in the saved order, and the saved order as the person drags the groups. */
export const orderFeature: Feature = {
  name: "order",
  listen() {
    followed = new Map();
  },
  round,
};
