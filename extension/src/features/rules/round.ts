import type { Shared } from "@layby/shared";
import { arrange, type Step } from "../../tabs/arrange";
import type { Feature, Round } from "../../tabs/feature";
import type { Keeper } from "../../tabs/keeper";
import type { OpenTab, SavedTab } from "../../tabs/saved-tab";
import { sort } from "./sort";

/**
 * Settles whether a link's new tab joins the group it opened in, and ends that once a rule gives
 * the tab another. Others are the same objects.
 */
function settleLinks({ saved, rules }: Round, { groups, linksJoinGroup }: Shared): OpenTab[] {
  return saved.map((tab) => {
    if (!tab.linked && tab.joined === null) return tab;
    const { group, pin } = rules.settle(tab);
    if (!tab.linked) return group && group.id !== tab.joined ? { ...tab, joined: null } : tab;
    if (!linksJoinGroup || !tab.putIn || group || pin) return { ...tab, linked: false };
    // An edit may have renamed the group first. Then this waits until the tab has followed it.
    const joined = groups.find(({ name }) => name === tab.putIn);
    return joined ? { ...tab, joined: joined.id, linked: false } : tab;
  });
}

/**
 * Saves who pinned or grouped a tab together with the mark that it's moving. Saved later, a stop
 * in between would leave it looking like the person's, and saved earlier, a comparison would drop it.
 */
function notingWho(keeper: Keeper, steps: Step[], tabs: OpenTab[]): Keeper {
  const { store } = keeper;
  const titles = new Map(tabs.flatMap(({ group }) => (group ? [[group.id, group.title]] : [])));
  const pinning = new Set<number>();
  const putIn = new Map<number, string | undefined>();
  for (const step of steps) {
    if (step.do === "pin" && step.pinned) pinning.add(step.tabId);
    if (step.do === "group") {
      const title = typeof step.into === "number" ? titles.get(step.into) : step.into.title;
      for (const tabId of step.tabIds) putIn.set(tabId, title);
    }
    if (step.do === "set-group" && step.title !== undefined) {
      titles.set(step.groupId, step.title);
      for (const { tabId, group } of tabs) {
        if (group?.id === step.groupId) putIn.set(tabId, step.title);
      }
    }
  }

  function withMarks(tab: SavedTab): SavedTab {
    // One that is pinned or moved by now is where the person put it.
    if (tab.state !== "open" || tab.movedByHand) return tab;
    if (tab.pinned && tab.pinnedBy !== "rule") return tab;
    if (pinning.has(tab.tabId)) return { ...tab, pinnedBy: "rule" };
    return putIn.has(tab.tabId) ? { ...tab, putIn: putIn.get(tab.tabId) } : tab;
  }
  return {
    ...keeper,
    store: {
      ...store,
      write: (change) => store.write({ ...change, put: change.put?.map(withMarks) }),
    },
  };
}

async function round(current: Round): Promise<boolean> {
  const { keeper, saved, settings, rules } = current;
  const tabs = settleLinks(current, settings.shared);
  const put = tabs.filter((tab, place) => tab !== saved[place]);
  if (put.length > 0) await keeper.store.write({ put });
  const steps = sort(tabs, settings.shared, rules);
  const isArranged = await arrange(notingWho(keeper, steps, tabs), steps);
  return put.length > 0 || isArranged;
}

/** Puts each open tab in the group its rules give, or pins it, unless the person has moved it. */
export const rulesFeature: Feature = { name: "rules", round };
