import {
  groupTabs,
  type LiveTab,
  liveTabs,
  moveGroup,
  moveTab,
  refusal,
  setGroup,
  setPinned,
} from "../chrome/tabs";
import type { Keeper } from "./keeper";
import type { Group, OpenTab } from "./saved-tab";

export type Step =
  | { do: "pin"; tabId: number; pinned: boolean }
  | {
      do: "group";
      tabIds: number[];
      into: number | { title: string; color: string; collapsed: boolean; windowId: number };
    }
  | { do: "move-tab"; tabId: number; index: number }
  | { do: "move-group"; groupId: number; index: number }
  | { do: "set-group"; groupId: number; title?: string; collapsed?: boolean };

/** Whether a group looks like Layby's own for dormant tabs. The person can have one like it. */
export function looksDormant(group: Group): boolean {
  return group.color === "grey" && /^Dormant( \d+)?$/.test(group.title);
}

/** Chrome's ids of the groups Layby made for dormant tabs. */
export function dormantGroups(tabs: OpenTab[]): Set<number> {
  const recorded = tabs.flatMap(({ group, parkedIn }) =>
    group && group.id === parkedIn && looksDormant(group) ? [group.id] : [],
  );
  return new Set(recorded);
}

const idsOf = (tabs: LiveTab[]) => tabs.map((tab) => tab.tabId);
const membersOf = (groupId: number, live: LiveTab[]) =>
  live.filter((tab) => tab.group?.id === groupId);

/** Where Chrome puts something of this size, which is never past the end of the window. */
function placeFor(index: number, size: number, windowId: number, live: LiveTab[]): number {
  const last = live.filter((tab) => tab.windowId === windowId).length - size;
  return index < 0 ? last : Math.min(index, last);
}

/** Chrome also keeps each tab on its own side of where the pinned tabs end. */
function placeForTab(index: number, { windowId, pinned }: LiveTab, live: LiveTab[]): number {
  const pins = live.filter((tab) => tab.windowId === windowId && tab.pinned).length;
  const place = placeFor(index, 1, windowId, live);
  return pinned ? Math.min(place, pins - 1) : Math.max(place, pins);
}

/** The part of a step that would still change something. `free` holds the tabs it may touch. */
function remaining(step: Step, live: LiveTab[], free: LiveTab[]): Step | null {
  switch (step.do) {
    case "pin": {
      const tab = free.find(({ tabId }) => tabId === step.tabId);
      return tab && tab.pinned !== step.pinned ? step : null;
    }
    case "group": {
      const { into } = step;
      const tabs = free.filter(({ tabId }) => step.tabIds.includes(tabId));
      if (typeof into === "number") {
        const joining = tabs.filter(({ group }) => group?.id !== into);
        const isThere = membersOf(into, live).length > 0;
        return isThere && joining.length > 0 ? { ...step, tabIds: idsOf(joining) } : null;
      }
      const [first] = tabs;
      if (!first) return null;
      const isDone =
        first.windowId === into.windowId &&
        first.group?.title === into.title &&
        first.group.color === into.color &&
        tabs.every(({ group }) => group?.id === first.group?.id);
      return isDone ? null : { ...step, tabIds: idsOf(tabs) };
    }

    case "move-tab": {
      const tab = free.find(({ tabId }) => tabId === step.tabId);
      return tab && tab.index !== placeForTab(step.index, tab, live) ? step : null;
    }
    case "move-group": {
      const members = membersOf(step.groupId, live);
      const [first] = members;
      if (!first) return null;
      const start = Math.min(...members.map(({ index }) => index));
      const wanted = placeFor(step.index, members.length, first.windowId, live);
      return start !== wanted ? step : null;
    }
    case "set-group": {
      const group = membersOf(step.groupId, free)[0]?.group;
      const { title = group?.title, collapsed = group?.collapsed } = step;
      return group && (group.title !== title || group.collapsed !== collapsed) ? step : null;
    }
  }
}

function movedBy(step: Step, live: LiveTab[]): number[] {
  switch (step.do) {
    case "pin":
    case "move-tab":
      return [step.tabId];
    case "group":
      return step.tabIds;
    case "move-group":
      return idsOf(membersOf(step.groupId, live));
    case "set-group":
      return step.title === undefined ? [] : idsOf(membersOf(step.groupId, live));
  }
}

/** `groupOf` has the group each tab should be in, and follows what the step changes. */
async function take(step: Step, groupOf: Map<number, number | null>): Promise<void> {
  switch (step.do) {
    case "pin":
      await setPinned(step.tabId, step.pinned);
      groupOf.set(step.tabId, null);
      return;
    case "group": {
      const groupId = await groupTabs(step.tabIds, step.into);
      for (const tabId of step.tabIds) groupOf.set(tabId, groupId);
      return;
    }
    case "move-tab":
      await moveTab(step.tabId, step.index);
      // Chrome can take a tab out of a group, or into one, when it moves it.
      groupOf.delete(step.tabId);
      return;
    case "move-group":
      return moveGroup(step.groupId, step.index);
    case "set-group":
      return setGroup(step.groupId, { title: step.title, collapsed: step.collapsed });
  }
}

/**
 * The only way a feature moves, groups, pins or renames. Only inside `inTurn`. False when there
 * is nothing to do. Each tab is marked as moving first, because Chrome sends the same events for
 * a move by the person.
 */
export async function arrange(keeper: Keeper, steps: Step[]): Promise<boolean> {
  if (steps.length === 0) return false;
  const { store } = keeper;
  const before = await store.open();
  const marked = before.filter((tab) => tab.movedByHand).map((tab) => tab.key);
  const pinned = new Set(before.filter((tab) => tab.pinned).map((tab) => tab.tabId));
  for (const step of steps) if (step.do === "pin" && step.pinned) pinned.add(step.tabId);
  const { saved, live, draggedGroups } = await keeper.sync();
  // What the person moves or pins after these steps were worked out stays where they put it.
  const theirs = new Set(
    saved.filter((tab) => tab.movedByHand && !marked.includes(tab.key)).map((tab) => tab.tabId),
  );
  const wanted = steps.filter(
    (step) => step.do !== "move-group" || !draggedGroups.includes(step.groupId),
  );
  const rest = (step: Step, tabs: LiveTab[]) =>
    remaining(
      step,
      tabs,
      // A pin makes no mark, and grouping the tab would undo it.
      tabs.filter((tab) => !theirs.has(tab.tabId) && (!tab.pinned || pinned.has(tab.tabId))),
    );

  const first = wanted.findIndex((step) => rest(step, live));
  if (first === -1) return false;
  // One that changes nothing now may do so once those before it are taken.
  const todo = wanted.slice(first);
  const touched = new Set(todo.flatMap((step) => movedBy(step, live)));
  const moving = saved.filter(({ tabId }) => touched.has(tabId));
  if (moving.length > 0) {
    await store.write({ put: moving.map((tab) => ({ ...tab, moving: true })) });
  }

  const regrouped = new Set<number>();
  /** Ends the marks, so that a move by the person from now on counts as theirs. */
  async function finish(): Promise<void> {
    // Without its mark, the comparison sees that the person moved it.
    const put = moving.filter(({ tabId }) => regrouped.has(tabId));
    if (put.length > 0) await store.write({ put });
    await keeper.sync();
  }

  const groupOf = new Map(live.map(({ tabId, group }) => [tabId, group?.id ?? null]));
  let isChanged = false;
  try {
    for (const step of todo) {
      const latest = await liveTabs();
      for (const { tabId, group } of latest) {
        if (!groupOf.has(tabId) || groupOf.get(tabId) === (group?.id ?? null)) continue;
        theirs.add(tabId);
        regrouped.add(tabId);
      }
      const left = rest(step, latest);
      if (!left) continue;
      try {
        await take(left, groupOf);
        isChanged = true;
      } catch (error) {
        if (refusal(error) !== "gone") throw error;
      }
    }
  } catch (error) {
    await finish().catch(() => {});
    throw error;
  }
  await finish();
  return isChanged;
}
