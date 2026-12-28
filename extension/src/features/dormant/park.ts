import { dormantAt, type Rules, type Shared } from "@layby/shared";
import { isOwnPage } from "../../chrome/pages";
import { dormantGroups, looksDormant, type Step } from "../../tabs/arrange";
import type { OpenTab } from "../../tabs/saved-tab";

export type Parking = {
  /** Tabs that Layby put in the group and has to take out again. */
  waking: OpenTab[];
  /** Records whose `dormant` no longer holds. */
  put: OpenTab[];
  /** For once the tabs in `waking` have left. */
  steps: Step[];
};

/** Chrome makes a group before it's named, and a stop can come between. Only naming sets `dormant`. */
const isCutShort = ({ group, dormant }: OpenTab) => group?.title === "" && !dormant;

/** Whether Layby put it in the group it's in. A tab the person drags in is only `dormant`. */
const isParked = (tab: OpenTab) =>
  tab.group !== null &&
  tab.group.id === tab.parkedIn &&
  !tab.movedByHand &&
  (looksDormant(tab.group) || isCutShort(tab));

/** The steps for one window. `dormant` has the ids of Layby's groups. */
function stepsFor(
  tabs: OpenTab[],
  waking: Set<OpenTab>,
  joining: Set<OpenTab>,
  dormant: Set<number>,
): Step[] {
  const steps: Step[] = [];
  let tabIds = tabs.filter((tab) => joining.has(tab)).map((tab) => tab.tabId);
  const groups = Map.groupBy(tabs, ({ group }) => group?.id);
  for (const [groupId, members] of groups) {
    if (groupId === undefined || !dormant.has(groupId)) continue;
    const staying = members.filter((tab) => !waking.has(tab));
    // Chrome drops a group as its last tab leaves.
    if (staying.length === 0) continue;
    const isJoined = tabIds.length > 0;
    if (isJoined) steps.push({ do: "group", tabIds, into: groupId });
    // A visible Chrome can open a closed group when a tab joins it.
    const isClosedAgain = isJoined && members[0]?.group?.collapsed;
    const title = `Dormant ${staying.length + tabIds.length}`;
    tabIds = [];
    if (isClosedAgain || members.some((tab) => waking.has(tab) && tab.active)) {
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
  const inDormant = dormantGroups(tabs);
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
    const isIn = tab.group !== null && inDormant.has(tab.group.id);
    if (at !== null && !isIn && (wasParked || at <= now)) joining.add(tab);

    const dormant = isIn && (tab.dormant || wasParked);
    if (dormant !== tab.dormant) put.push({ ...tab, dormant });
  }
  const windows = Map.groupBy(tabs, (tab) => tab.windowId);
  return {
    waking: [...waking],
    put,
    steps: [...windows.values()].flatMap((each) => stepsFor(each, waking, joining, inDormant)),
  };
}
