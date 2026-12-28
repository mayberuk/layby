import type { Rules, Shared } from "@layby/shared";
import { dormantGroups, type Step } from "../../tabs/arrange";
import type { OpenTab } from "../../tabs/saved-tab";

type Item = {
  tabs: OpenTab[];
  /** Lower goes further left. Null for one the person placed, which follows what is before it. */
  rank: number | null;
};

/** The rank of what a rule places at the start, below every place in the saved order. */
const START = -1;

/** A group, or a tab without one. */
type Block = Item & {
  groupId: number | null;
  /** Its id in the saved order. Null when the person or a rule decides its place. */
  id: string | null;
};

/** An item with those that follow it. */
type Unit<T extends Item> = { items: T[]; rank: number };
type Run<T extends Item> = { unit: Unit<T>; weight: number; before: Run<T> | null };

export function byWindow(tabs: OpenTab[]): OpenTab[][] {
  const inOrder = tabs.toSorted((a, b) => a.index - b.index);
  return [...Map.groupBy(inOrder, (tab) => tab.windowId).values()];
}

/** The unpinned tabs of one window, from left to right. */
export function blocksOf(tabs: OpenTab[], shared: Shared, rules: Rules): Block[] {
  const dormant = dormantGroups(tabs);
  const idByName = new Map(shared.groups.map(({ id, name }) => [name, id]));

  function known(tab: OpenTab, id: string | null): Block {
    const isKnown = id !== null && shared.order.includes(id);
    const rank = isKnown ? shared.order.indexOf(id) : null;
    return { tabs: [tab], groupId: tab.group?.id ?? null, id: isKnown ? id : null, rank };
  }

  function blockOf(tab: OpenTab): Block {
    const { group } = tab;
    if (group && dormant.has(group.id)) return known(tab, "dormant");
    if (group) return known(tab, idByName.get(group.title) ?? null);
    if (tab.movedByHand) return known(tab, null);
    const { place } = rules.settle(tab);
    if (place === null) return known(tab, "other");
    return { ...known(tab, null), rank: place === "start" ? START : shared.order.length };
  }

  const blocks: Block[] = [];
  for (const tab of tabs) {
    if (tab.pinned) continue;
    const last = blocks.at(-1);
    if (tab.group && last?.groupId === tab.group.id) last.tabs.push(tab);
    else blocks.push(blockOf(tab));
  }
  return blocks;
}

/** `front` is how many follow nothing, because the person placed them before all the others. */
function unitsOf<T extends Item>(row: T[]): { units: Unit<T>[]; front: number } {
  const units: Unit<T>[] = [];
  for (const item of row) {
    if (item.rank !== null) units.push({ items: [item], rank: item.rank });
    else units.at(-1)?.items.push(item);
  }
  const following = units.reduce((sum, { items }) => sum + items.length, 0);
  return { units, front: row.length - following };
}

const count = (items: Item[]) => items.reduce((sum, { tabs }) => sum + tabs.length, 0);

/**
 * The units that can stay while the rest move around them. What the person placed counts most, so
 * it moves only when it would otherwise lose the one it follows. What they placed in front never
 * has to move, so keeping its neighbour counts less. Then the most items stay, and then tabs.
 */
function staying<T extends Item>(units: Unit<T>[], front: number): Set<Unit<T>> {
  const base = units.reduce((sum, { items }) => sum + count(items), 1);
  const weigh = (unit: Unit<T>) => {
    const { items } = unit;
    const placed = 2 * (items.length - 1) + (front > 0 && unit === units[0] ? 1 : 0);
    return (placed * base + items.length) * base + count(items);
  };
  const heavier = (a: Run<T> | null, b: Run<T>) => (a && a.weight >= b.weight ? a : b);

  const runs: Run<T>[] = [];
  for (const unit of units) {
    // It goes in front of those the person placed there.
    if (front > 0 && unit.rank === START) continue;
    const before = runs
      .filter((run) => run.unit.rank <= unit.rank)
      .reduce<Run<T> | null>(heavier, null);
    runs.push({ unit, weight: weigh(unit) + (before?.weight ?? 0), before });
  }
  const stay = new Set<Unit<T>>();
  for (let run = runs.reduce<Run<T> | null>(heavier, null); run; run = run.before) {
    stay.add(run.unit);
  }
  return stay;
}

/** The row as it should be, and each move with its index in tabs once those before it are made. */
function sorted<T extends Item>(row: T[]): { row: T[]; moves: { item: T; index: number }[] } {
  const { units, front } = unitsOf(row);
  const stay = staying(units, front);
  const moves: { item: T; index: number }[] = [];
  let latest = row;
  let place = 0;
  const lastInFront = row[front - 1];
  const isBeside = units[0] !== undefined && stay.has(units[0]);
  for (const unit of units.toSorted((a, b) => a.rank - b.rank)) {
    if (lastInFront && !isBeside && unit.rank !== START) {
      place = Math.max(place, latest.indexOf(lastInFront) + 1);
    }
    for (const item of unit.items) {
      const from = latest.indexOf(item);
      if (stay.has(unit)) {
        place = from + 1;
        continue;
      }
      const to = from < place ? place - 1 : place;
      place = to + 1;
      latest = latest.toSpliced(from, 1).toSpliced(to, 0, item);
      moves.push({ item, index: count(latest.slice(0, to)) });
    }
  }
  return { row: latest, moves };
}

const PLACES = { start: START, end: 1 };

function insideGroup(tabs: OpenTab[], first: number, rules: Rules): Step[] {
  const row = tabs.map((tab) => {
    const { place } = rules.settle(tab);
    const rank = tab.movedByHand ? null : place ? PLACES[place] : 0;
    return { tabs: [tab], rank, tabId: tab.tabId };
  });
  return sorted(row).moves.map(({ item, index }) => ({
    do: "move-tab",
    tabId: item.tabId,
    index: first + index,
  }));
}

/** The fewest moves that put every window's groups and tabs in the saved order. */
export function lineUp(tabs: OpenTab[], shared: Shared, rules: Rules): Step[] {
  return byWindow(tabs).flatMap((window) => {
    const pinned = window.filter((tab) => tab.pinned).length;
    const { row, moves } = sorted(blocksOf(window, shared, rules));
    const steps = moves.flatMap<Step>(({ item, index }) =>
      item.groupId === null
        ? item.tabs.map(({ tabId }) => ({ do: "move-tab", tabId, index: pinned + index }))
        : { do: "move-group", groupId: item.groupId, index: pinned + index },
    );
    let first = pinned;
    for (const { groupId, tabs: members } of row) {
      if (groupId !== null) steps.push(...insideGroup(members, first, rules));
      first += members.length;
    }
    return steps;
  });
}
