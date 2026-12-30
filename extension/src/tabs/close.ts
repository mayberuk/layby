import { now } from "../chrome/clock";
import {
  type LiveTab,
  liveTabs,
  type Refusal,
  refusal,
  removeTab,
  unloadTab,
} from "../chrome/tabs";
import type { Keeper } from "./keeper";
import type { Leaving, OpenTab } from "./saved-tab";

export type MayClose = (
  tab: OpenTab,
  live: LiveTab,
  all: LiveTab[],
  now: number,
  saved: OpenTab[],
) => boolean;

type Wanted = { key: string; leaving: Leaving };
type OnAnswer = (key: string, refused: Refusal | null) => void;
type Result = { closing: string[]; stayed: string[] };

const UNLOAD_AGAIN_IN = 60 * 60_000;

/** Null when the tab has no open record. */
async function closeQuietly(
  keeper: Keeper,
  { key, leaving }: Wanted,
  mayClose: MayClose,
  onAnswer: OnAnswer,
): Promise<keyof Result | null> {
  const { store, closing } = keeper;

  async function look(): Promise<OpenTab | "gone" | "stays"> {
    const { saved, live } = await keeper.sync();
    const tab = saved.find((each) => each.key === key);
    const shown = live.find(({ tabId }) => tabId === tab?.tabId);
    if (!tab || !shown) return "gone";
    // A comparison takes the mark off a tab that went to another page.
    if (closing.has(key) && !tab.leaving) return "stays";
    return mayClose(tab, shown, live, now(), saved) ? tab : "stays";
  }

  const before = await look();
  if (before === "gone") return null;
  if (before === "stays" || closing.has(key)) return "stayed";
  closing.add(key);
  try {
    await store.write({ put: [{ ...before, leaving }] });
    const marked = await look();
    if (typeof marked === "string") return marked === "gone" ? "closing" : "stayed";

    const tabId = await unloadTab(marked.tabId);
    if (tabId === null) {
      if ((await look()) === "gone") return "closing";
      const [tab] = await store.get([key]);
      const notBefore = now() + UNLOAD_AGAIN_IN;
      if (tab?.state === "open") {
        await store.write({ put: [{ ...tab, leaving: null, notBefore }] });
      }
      return "stayed";
    }
    // Its place alone may not find it again, because the person can move tabs meanwhile.
    if (tabId !== marked.tabId) await store.write({ put: [{ ...marked, tabId }] });
    const unloaded = await look();
    if (typeof unloaded === "string") return unloaded === "gone" ? "closing" : "stayed";

    const why = await removeTab(unloaded.tabId).then(() => null, refusal);
    if (why === null || why === "gone") return "closing";
    onAnswer(key, why);
    return "stayed";
  } finally {
    closing.delete(key);
  }
}

/**
 * Closes tabs without waiting for pages that ask "Leave site?". Only inside `inTurn`.
 * A tab with no open record is in neither list. One that may still be asking from an earlier call
 * has stayed, because Chrome closes a page that is asked twice. `onAnswer` hears why Chrome refused
 * a tab, or null once it has gone, which can be long after this returns.
 *
 * "quietly" unloads each page first, so that it can't ask. What was typed in it is lost.
 */
export async function closeTabs(
  keeper: Keeper,
  tabs: Wanted[],
  mayClose: MayClose,
  onAnswer: OnAnswer = () => {},
  how: "ask" | "quietly" = "ask",
): Promise<Result> {
  const { store, closing } = keeper;
  if (how === "quietly") {
    const result: Result = { closing: [], stayed: [] };
    // One at a time, because a stop after unloading leaves only a tab's place to find it by, and
    // each tab that closes shifts the rest.
    for (const tab of tabs) {
      const list = await closeQuietly(keeper, tab, mayClose, onAnswer);
      if (list) result[list].push(tab.key);
      if (list === "closing") onAnswer(tab.key, null);
    }
    await keeper.sync().catch(() => {});
    return result;
  }

  const wanted = new Map(tabs.map(({ key, leaving }) => [key, leaving]));
  const { saved } = await keeper.sync();
  const found = saved.filter(({ key }) => wanted.has(key));
  const stayed = new Set(found.map(({ key }) => key).filter((key) => closing.has(key)));
  const marked = found.flatMap((tab) => {
    const leaving = wanted.get(tab.key);
    if (!leaving || stayed.has(tab.key)) return [];
    if (leaving.to === "closed" && leaving.why.kind === "moved") delete tab.sending;
    return [{ ...tab, leaving }];
  });
  if (marked.length === 0) return { closing: [], stayed: [...stayed] };
  await store.write({ put: marked });

  const all = await liveTabs();
  const byId = new Map(all.map((tab) => [tab.tabId, tab]));
  for (const tab of marked) {
    const { key, tabId } = tab;
    const live = byId.get(tabId);
    if (!live) continue;
    if (!mayClose(tab, live, all, now(), saved)) {
      closing.delete(key);
      stayed.add(key);
      continue;
    }
    closing.add(key);
    // In turn, because a comparison under way may have read this tab before it went.
    const gone = () => {
      keeper
        .inTurn(async () => {
          closing.delete(key);
          // With the last window gone, comparisons ignore the empty list as Chrome may be quitting.
          const { leaving } = tab;
          if (leaving.to !== "closed" || leaving.why.kind !== "moved") return;
          const [record] = await store.get([key]);
          if (record?.state !== "open" || record.tabId !== tabId || !record.leaving) return;
          const { why, closedAt } = leaving;
          await store.write({ put: [{ ...record, state: "closed", why, closedAt }] });
        })
        .catch(() => {});
    };
    removeTab(tabId).then(
      () => {
        gone();
        onAnswer(key, null);
      },
      (error: unknown) => {
        const why = refusal(error);
        if (why === "gone") gone();
        else {
          closing.delete(key);
          stayed.add(key);
        }
        onAnswer(key, why === "gone" ? null : why);
      },
    );
  }

  // Chrome answers in order, so any refusal is known before this reads the tabs. Its own failure
  // isn't passed on, because tabs have closed by now and the next comparison does the same work.
  await keeper.sync().catch(() => {});
  const keys = found.map((tab) => tab.key);
  return {
    closing: keys.filter((key) => !stayed.has(key)),
    stayed: keys.filter((key) => stayed.has(key)),
  };
}

/**
 * Goes on closing tabs whose pages may still ask "Leave site?" from before the background code
 * stopped, so that they keep their reason. Only before the first comparison, which forgets it.
 */
export async function resumeClosing({ store, closing }: Keeper): Promise<void> {
  const leaving = (await store.open()).filter((tab) => tab.leaving);
  if (leaving.length === 0) return;
  // Chrome keeps a page that asks in front, so any other tab was never asked, or has stayed.
  const front = new Map((await liveTabs()).map((tab) => [tab.tabId, tab.active && tab.url]));
  for (const { key, tabId, url } of leaving) {
    if (front.get(tabId) === url) closing.add(key);
  }
}

/**
 * Makes each comparison notice when the person chose to stay on a page that asked "Leave site?".
 * Chrome never says so, but it keeps that page in front until they answer.
 */
export function noticeStaying(keeper: Keeper): Keeper {
  const { store, closing } = keeper;

  async function sync() {
    if (closing.size === 0) return keeper.sync();
    const before = (await store.open()).filter((tab) => closing.has(tab.key));
    const result = await keeper.sync();
    const byId = new Map(result.live.map((tab) => [tab.tabId, tab]));
    const stayed = before.filter((tab) => {
      const live = byId.get(tab.tabId);
      return live && ((tab.active && !live.active) || tab.url !== live.url);
    });
    if (stayed.length === 0) return result;
    for (const { key } of stayed) closing.delete(key);
    return keeper.sync();
  }

  return { ...keeper, sync };
}
