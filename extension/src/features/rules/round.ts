import type { RuleGroup, Shared } from "@layby/shared";
import { now } from "../../chrome/clock";
import { openStore } from "../../chrome/store";
import { arrange, isDormantGroup, type Step } from "../../tabs/arrange";
import type { Feature, Round } from "../../tabs/feature";
import type { Keeper } from "../../tabs/keeper";
import type { Group, OpenTab, SavedTab } from "../../tabs/saved-tab";
import { sort } from "./sort";

/** Chrome stops idle code no sooner, so a tab younger than this at a start may not be sorted yet. */
const IDLE = 30_000;

let startedAt = 0;
/** The records as the last run left them, or null when they couldn't be read. */
let left: Promise<OpenTab[] | null> = Promise.resolve(null);
/** The group each tab was in at the last round, by the tab's key. Null until the first round. */
let known: Map<string, Group | null> | null = null;
/**
 * The rules' groups, after those an edit renamed or removed since sorting last had nothing to do.
 * Tabs still sit in groups with the old names, which would otherwise look like the person's own.
 */
let used: RuleGroup[] = [];

const groupsByKey = (tabs: OpenTab[]) => new Map(tabs.map(({ key, group }) => [key, group]));

async function readLeft(): Promise<OpenTab[] | null> {
  try {
    return await (await openStore()).open();
  } catch {
    return null;
  }
}

function listen(): void {
  startedAt = now();
  known = null;
  used = [];
  // Asked for before the first comparison, which saves what a group was renamed to over its old name.
  left = readLeft();
}

/** The tabs with what sorting has to know about them. One with nothing new is the same object. */
function noted(
  { saved, live, rules }: Round,
  { groups, linksJoinGroup }: Shared,
  before: ReadonlyMap<string, Group | null>,
): OpenTab[] {
  const names = new Set(groups.map(({ name }) => name));
  const liveById = new Map(live.map((tab) => [tab.tabId, tab]));

  function joinedOf(tab: OpenTab): string | null {
    const { key, tabId, joined, group } = tab;
    if (joined !== null && names.has(joined)) return joined;
    if (joined !== null) {
      const renamed = groups.find(({ id }) => id === used.find(({ name }) => name === joined)?.id);
      if (renamed) return renamed.name;
      if (group?.title !== joined) return null;
      // An edit made it part of another group, so this tab goes where the others in it go.
      const others = saved.filter((each) => each.group?.id === group.id && !each.movedByHand);
      const going = new Set(others.flatMap((each) => rules.settle(each).group?.name ?? []));
      const [name = null] = going;
      return going.size === 1 ? name : null;
    }
    if (!linksJoinGroup || !group || !names.has(group.title) || before.has(key)) return null;
    // Chrome puts a link's tab in the group of the tab it was opened from by itself.
    const opener = liveById.get(liveById.get(tabId)?.opener ?? -1);
    if (opener?.group?.id !== group.id) return null;
    const outcome = rules.settle(tab);
    return outcome.group || outcome.pin ? null : group.title;
  }

  /** Renaming a group in the tab bar makes it the person's own. Layby only uses the rules' names. */
  function isRenamed(tab: OpenTab, joined: string | null): boolean {
    const { key, group } = tab;
    const earlier = before.get(key);
    if (!group || earlier?.id !== group.id || earlier.title === group.title) return false;
    return !isDormantGroup(group) && group.title !== (rules.settle(tab).group?.name ?? joined);
  }

  return saved.map((tab) => {
    if (tab.movedByHand || tab.dormant) return tab;
    const joined = joinedOf(tab);
    const movedByHand = isRenamed(tab, joined);
    return movedByHand || joined !== tab.joined ? { ...tab, joined, movedByHand } : tab;
  });
}

/**
 * Saves who pinned a tab together with the mark that it's moving. Saved later, a stop in between
 * would leave the pin looking like the person's, and saved earlier, a comparison would drop it.
 */
function notingPins(keeper: Keeper, steps: Step[]): Keeper {
  const { store } = keeper;
  const pinning = new Set(
    steps.flatMap((step) => (step.do === "pin" && step.pinned ? step.tabId : [])),
  );
  const withPinner = (tab: SavedTab): SavedTab =>
    // One that is pinned by now was pinned by the person.
    tab.state === "open" && !tab.pinned && pinning.has(tab.tabId)
      ? { ...tab, pinnedBy: "rule" }
      : tab;
  return {
    ...keeper,
    store: {
      ...store,
      write: (change) => store.write({ ...change, put: change.put?.map(withPinner) }),
    },
  };
}

async function round(current: Round): Promise<boolean> {
  const { keeper, saved, settings, rules } = current;
  const { shared } = settings;
  known ??= groupsByKey(
    ((await left) ?? saved).filter(({ openedAt }) => openedAt < startedAt - IDLE),
  );
  const tabs = noted(current, shared, known);
  const put = tabs.filter((tab, place) => tab !== saved[place]);
  if (put.length > 0) await keeper.store.write({ put });
  known = groupsByKey(tabs);

  const old = used.filter(({ name }) => !shared.groups.some((group) => group.name === name));
  used = [...old, ...shared.groups];
  const steps = sort(tabs, { ...shared, groups: used }, rules);
  if (steps.length === 0) used = shared.groups;
  const isArranged = await arrange(notingPins(keeper, steps), steps);
  for (const step of steps) {
    if (step.do !== "set-group" || step.title === undefined) continue;
    for (const [key, group] of known) {
      if (group?.id === step.groupId) known.set(key, { ...group, title: step.title });
    }
  }
  return put.length > 0 || isArranged;
}

/** Puts each open tab in the group its rules give, or pins it, unless the person has moved it. */
export const rulesFeature: Feature = { name: "rules", listen, round };
