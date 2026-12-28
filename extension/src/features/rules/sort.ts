import type { RuleGroup, Rules, Shared } from "@layby/shared";
import { faviconUrl } from "../../chrome/favicon";
import type { Step } from "../../tabs/arrange";
import type { Group, OpenTab } from "../../tabs/saved-tab";

/** Chrome gives an empty address for a moment, and a link's tab can start on a blank page. */
const NO_PAGE = ["", "about:blank", "chrome://newtab/", "chrome://new-tab-page/"];

type LiveGroup = Group & { windowId: number };

/** The groups as they will be once the steps so far are taken. */
function groupsOf(tabs: OpenTab[]) {
  const all: LiveGroup[] = [];
  const holding = new Map<number, LiveGroup | null>();
  for (const { tabId, windowId, group } of tabs) {
    let found = group && all.find(({ id }) => id === group.id);
    if (group && !found) all.push((found = { ...group, windowId }));
    holding.set(tabId, found ?? null);
  }
  const members = (group: LiveGroup) => tabs.filter(({ tabId }) => holding.get(tabId) === group);
  return {
    all,
    members,
    of: (tabId: number) => holding.get(tabId) ?? null,
    put: (tabIds: number[], group: LiveGroup | null) => {
      for (const tabId of tabIds) holding.set(tabId, group);
    },
    // Chrome drops a group as its last tab leaves, so an empty one can't be joined.
    named: (title: string, windowId: number) =>
      all.find(
        (group) =>
          group.title === title && group.windowId === windowId && members(group).length > 0,
      ),
  };
}

/** What has to change for each tab to be where the rules put it. */
export function sort(tabs: OpenTab[], shared: Shared, rules: Rules): Step[] {
  const ownPages = new URL("/", faviconUrl("")).href;
  const byId = new Map(shared.groups.map((group) => [group.id, group]));
  const byName = new Map(shared.groups.map((group) => [group.name, group]));
  const inOrder = tabs.toSorted((a, b) => a.windowId - b.windowId || a.index - b.index);
  const groups = groupsOf(inOrder);
  const steps: Step[] = [];

  const ownGroup = (tab: OpenTab) => rules.settle(tab).group ?? byId.get(tab.joined ?? "") ?? null;

  /** Where a tab goes that no rule groups. Undefined when nothing says, so that it's left alone. */
  function linkGroup(tab: OpenTab): RuleGroup | null | undefined {
    const { joined, linked, putIn, group } = tab;
    if (!putIn || (joined === null && !linked)) return null;
    const named = byName.get(putIn);
    if (named) return named;
    // An edit merged or renamed its group, or took it from the rules, so it goes where the rest go.
    const rest = inOrder.filter(
      (other) => other.group?.id === group?.id && other.putIn && !other.movedByHand,
    );
    const known = rest.filter((other) => ownGroup(other) || (!other.joined && !other.linked));
    const going = new Set(known.flatMap((other) => ownGroup(other) ?? []));
    if (going.size === 0 && known.length > 0) return null;
    return going.size === 1 ? [...going][0] : undefined;
  }

  /** Null for a tab that belongs in no group. One that is left alone, or pinned, isn't in here. */
  const wanted = new Map<number, RuleGroup | null>();
  for (const tab of inOrder) {
    const { tabId, url } = tab;
    if (tab.movedByHand || tab.dormant || (tab.group && !tab.putIn)) continue;
    if (NO_PAGE.includes(url) || url.startsWith(ownPages)) continue;
    const { pin } = rules.settle(tab);
    if (tab.pinned && (pin || tab.pinnedBy !== "rule")) continue;
    if (tab.pinned !== pin) {
      steps.push({ do: "pin", tabId, pinned: pin });
      groups.put([tabId], null);
    }
    if (pin) continue;
    const target = ownGroup(tab) ?? linkGroup(tab);
    if (target !== undefined) wanted.set(tabId, target);
  }

  for (const group of groups.all) {
    const [first, ...others] = groups.members(group).map(({ tabId }) => wanted.get(tabId));
    // A step can't change the colour, so a group of another colour is made new instead.
    if (!first || first.name === group.title || first.color !== group.color) continue;
    if (others.some((other) => other?.name !== first.name)) continue;
    if (groups.named(first.name, group.windowId)) continue;
    steps.push({ do: "set-group", groupId: group.id, title: first.name });
    group.title = first.name;
  }

  for (const { tabId, windowId } of inOrder) {
    const target = wanted.get(tabId);
    if (!target || groups.of(tabId)?.title === target.name) continue;
    const tabIds = inOrder
      .filter((tab) => tab.windowId === windowId && wanted.get(tab.tabId)?.name === target.name)
      .map((tab) => tab.tabId)
      .filter((id) => groups.of(id)?.title !== target.name);
    const { name: title, color } = target;
    const look = { title, color, collapsed: false, windowId };
    const there = groups.named(title, windowId);
    steps.push({ do: "group", tabIds, into: there?.id ?? look });
    const joined = there ?? { ...look, id: Number.NaN };
    if (!there) groups.all.push(joined);
    groups.put(tabIds, joined);
  }

  const leaving = inOrder.filter(({ tabId }) => groups.of(tabId) && wanted.get(tabId) === null);
  if (leaving.length > 0) steps.push({ do: "ungroup", tabIds: leaving.map(({ tabId }) => tabId) });
  return steps;
}
