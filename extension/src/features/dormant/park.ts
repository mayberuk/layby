import { dormantAt, type Rules, type Shared } from "@layby/shared";
import { isOwnPage } from "../../chrome/pages";
import { isDormantGroup, type Step } from "../../tabs/arrange";
import type { OpenTab } from "../../tabs/saved-tab";

/**
 * The Dormant group's id in the saved order. In `joined` it says that Layby put the tab there. A
 * tab the person drags in is `dormant` too, and every comparison drops `putIn` in this group.
 */
const DORMANT = "dormant";

export type Parking = {
  /** Tabs that Layby put in the group and has to take out again. */
  waking: OpenTab[];
  /** Records with marks that no longer hold taken off. */
  put: OpenTab[];
  /** Ids of the tabs that `steps` put in a group, each to be saved as `asParked`. */
  joining: number[];
  /** For once the tabs in `waking` have left. */
  steps: Step[];
};

export const asParked = (tab: OpenTab): OpenTab => ({ ...tab, joined: DORMANT });

const isInDormant = ({ group }: OpenTab) => group !== null && isDormantGroup(group);

/** Chrome makes a group before it's named, and a stop can come between. Only naming sets `dormant`. */
const isCutShort = ({ group, dormant }: OpenTab) => group?.title === "" && !dormant;

const isParked = (tab: OpenTab) =>
  tab.joined === DORMANT && !tab.movedByHand && (isInDormant(tab) || isCutShort(tab));

/** The steps for one window. */
function stepsFor(tabs: OpenTab[], waking: Set<OpenTab>, joining: Set<OpenTab>): Step[] {
  const steps: Step[] = [];
  let tabIds = tabs.filter((tab) => joining.has(tab)).map((tab) => tab.tabId);
  const groups = Map.groupBy(tabs.filter(isInDormant), ({ group }) => group!.id);
  for (const [groupId, members] of groups) {
    const staying = members.filter((tab) => !waking.has(tab));
    // Chrome drops a group as its last tab leaves.
    if (staying.length === 0) continue;
    if (tabIds.length > 0) steps.push({ do: "group", tabIds, into: groupId });
    const title = `Dormant ${staying.length + tabIds.length}`;
    tabIds = [];
    if (members.some((tab) => waking.has(tab) && tab.active)) {
      steps.push({ do: "set-group", groupId, title, collapsed: true });
    } else if (members[0]?.group?.title !== title) {
      steps.push({ do: "set-group", groupId, title });
    }
  }
  const [first] = tabs;
  if (first && tabIds.length > 0) {
    const { windowId } = first;
    const title = `Dormant ${tabIds.length}`;
    const into = { title, color: "grey", collapsed: true, windowId };
    steps.push({ do: "group", tabIds, into });
  }
  return steps;
}

/** What has to change for each window's Dormant group to hold the tabs that are dormant now. */
export function park(tabs: OpenTab[], shared: Shared, rules: Rules, now: number): Parking {
  const waking = new Set<OpenTab>();
  const joining = new Set<OpenTab>();
  const put: OpenTab[] = [];
  for (const tab of tabs) {
    const wasParked = isParked(tab);
    const timed = {
      ...tab,
      outcome: rules.settle(tab),
      group: tab.group !== null && !wasParked,
      // Sound keeps a tab from going dormant, but only going to it wakes it.
      inUse: tab.active || (tab.audible && !wasParked),
    };
    const at = isOwnPage(tab.url) ? null : dormantAt(timed, shared);
    if (at === null && wasParked) waking.add(tab);
    if (at !== null && !isInDormant(tab) && (wasParked || at <= now)) joining.add(tab);

    const dormant = isInDormant(tab) && (tab.dormant || wasParked);
    // A pin can be undone, which puts the tab back in the group.
    const isLeft = tab.joined === DORMANT && !wasParked && !joining.has(tab) && !tab.pinned;
    const joined = isLeft ? null : tab.joined;
    if (dormant !== tab.dormant || joined !== tab.joined) put.push({ ...tab, dormant, joined });
  }
  const windows = Map.groupBy(tabs, (tab) => tab.windowId);
  return {
    waking: [...waking],
    put,
    joining: [...joining].map((tab) => tab.tabId),
    steps: [...windows.values()].flatMap((each) => stepsFor(each, waking, joining)),
  };
}
