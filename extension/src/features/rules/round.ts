import type { Shared } from "@layby/shared";
import { now } from "../../chrome/clock";
import { openStore } from "../../chrome/store";
import { onTimer, setTimer } from "../../chrome/timers";
import { arrange, isDormantGroup, type Step } from "../../tabs/arrange";
import type { Feature, Round } from "../../tabs/feature";
import type { Keeper } from "../../tabs/keeper";
import type { Group, OpenTab, SavedTab } from "../../tabs/saved-tab";
import { sort } from "./sort";

/** Chrome stops idle code no sooner, so a tab younger than this at a start may not be sorted yet. */
const IDLE = 30_000;
/** As long as every failed save waits to be tried again. */
const TRY_AGAIN_IN = 60_000;
/** Starts the name of a timer, which ends with the key of a tab whose group couldn't be saved. */
const UNSAVED = "unsaved-join:";
/**
 * What `joined` holds for a link's tab in a group that isn't Layby's. No rule's group has an empty
 * name. Without this, once a group has gone from the rules, such a tab would look like one that a
 * rule had put there.
 */
const THEIRS = "";

let startedAt = 0;
/** The records as the last run left them, or null when they couldn't be read. */
let left: Promise<OpenTab[] | null> = Promise.resolve(null);
/** The group each tab was in at the last round, by the tab's key. Null until the first round. */
let known: Map<string, Group | null> | null = null;
/**
 * The names of the rules' groups with their ids, and those an edit renamed or removed since sorting
 * last had nothing to do. Tabs still sit in groups with the old names, which would otherwise look
 * like the person's own.
 */
let used = new Map<string, string | null>();
/** The groups from before the last edit, for a rename that a stop cut short. */
let undone = new Map<string, string>();
/** Keys of link's tabs whose group couldn't be saved, maybe by code that has stopped since. */
let unsaved = new Set<string>();

const groupsByKey = (tabs: OpenTab[]) => new Map(tabs.map(({ key, group }) => [key, group]));
const idsByName = ({ groups }: Shared) => new Map(groups.map(({ id, name }) => [name, id]));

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
  used = new Map();
  undone = new Map();
  unsaved = new Set();
  // The timer outlives the code, and nothing else can be counted on when saving fails.
  onTimer((name) => {
    if (name.startsWith(UNSAVED)) unsaved.add(name.slice(UNSAVED.length));
  });
  // Asked for before the first comparison, which saves what a group was renamed to over its old name.
  left = readLeft();
}

async function readUndone(keeper: Keeper): Promise<Map<string, string>> {
  try {
    const undo = await keeper.store.undo();
    return undo?.shared ? idsByName(undo.shared) : new Map();
  } catch {
    return new Map();
  }
}

/**
 * The names of groups Layby put tabs in that no rule has now. The code may have stopped, and
 * forgotten them, between an edit and the moves that follow it.
 */
function leftBehind(
  { saved, watch }: Round,
  { groups }: Shared,
  before: ReadonlyMap<string, Group | null>,
  isFirst: boolean,
): string[] {
  return saved.flatMap(({ key, group, joined, movedByHand, dormant, openedAt }) => {
    if (movedByHand || dormant || !group?.title || isDormantGroup(group)) return [];
    if (joined === THEIRS || groups.some(({ name }) => name === group.title)) return [];
    // A link's tab nothing is noted about yet. Only an edit takes a group from the rules.
    if (openedAt > watch.editedAt || (!isFirst && !before.has(key))) return [];
    const earlier = before.get(key);
    const isRenamed = earlier?.id === group.id && earlier.title !== group.title;
    return isRenamed ? [] : group.title;
  });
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
    if (joined && names.has(joined)) return joined;
    if (joined) {
      const earlierId = used.get(joined) ?? undone.get(joined);
      const renamed = groups.find(({ id }) => id === earlierId);
      if (renamed) return renamed.name;
      if (group?.title !== joined) return null;
      // An edit made it part of another group, so this tab goes where the others in it go.
      const others = saved.filter((each) => each.group?.id === group.id && !each.movedByHand);
      const going = new Set(others.flatMap((each) => rules.settle(each).group?.name ?? []));
      const [name = null] = going;
      return going.size === 1 ? name : null;
    }
    if (!group || isDormantGroup(group)) return null;
    if (!names.has(group.title)) return used.has(group.title) ? null : THEIRS;
    if (!linksJoinGroup || before.has(key)) return null;
    // Chrome puts a link's tab in the group of the tab it was opened from by itself.
    const opener = liveById.get(liveById.get(tabId)?.opener ?? -1);
    if (!unsaved.has(key) && opener?.group?.id !== group.id) return null;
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

/** When this fails, a timer keeps which tabs had joined, because code that starts later can't tell. */
async function saveNoted({ store }: Keeper, put: OpenTab[]): Promise<void> {
  try {
    await store.write({ put });
  } catch (error) {
    for (const { key, joined } of put) {
      if (joined) await setTimer(UNSAVED + key, now() + TRY_AGAIN_IN).catch(() => {});
    }
    throw error;
  }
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
  const isFirst = known === null;
  if (known === null) {
    undone = await readUndone(keeper);
    known = groupsByKey(
      ((await left) ?? saved).filter(
        ({ key, openedAt }) => openedAt < startedAt - IDLE && !unsaved.has(key),
      ),
    );
  }
  for (const name of leftBehind(current, shared, known, isFirst)) {
    if (!used.has(name)) used.set(name, null);
  }
  const tabs = noted(current, shared, known);
  const put = tabs.filter((tab, place) => tab !== saved[place]);
  if (put.length > 0) await saveNoted(keeper, put);
  known = groupsByKey(tabs);
  unsaved.clear();

  const ids = idsByName(shared);
  const steps = sort(tabs, shared, rules, new Set(used.keys()));
  used = steps.length === 0 ? ids : new Map([...used, ...ids]);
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
