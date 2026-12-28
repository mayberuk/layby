import { now } from "../chrome/clock";
import { type LiveTab, liveTabs, type Refusal, refusal, removeTab } from "../chrome/tabs";
import type { Keeper } from "./keeper";
import type { Leaving, OpenTab } from "./saved-tab";

export type MayClose = (tab: OpenTab, live: LiveTab, all: LiveTab[], now: number) => boolean;

/**
 * Closes tabs without waiting for pages that ask "Leave site?". Only inside `inTurn`.
 * A tab with no open record is in neither list. `onAnswer` hears why Chrome refused a tab, or null
 * once it has gone, which can be long after this returns.
 */
export async function closeTabs(
  keeper: Keeper,
  tabs: { key: string; leaving: Leaving }[],
  mayClose: MayClose,
  onAnswer: (key: string, refused: Refusal | null) => void = () => {},
): Promise<{ closing: string[]; stayed: string[] }> {
  const { store, closing } = keeper;
  const wanted = new Map(tabs.map(({ key, leaving }) => [key, leaving]));
  const { saved } = await keeper.sync();
  const marked = saved.flatMap((tab) => {
    const leaving = wanted.get(tab.key);
    return leaving ? [{ ...tab, leaving }] : [];
  });
  if (marked.length === 0) return { closing: [], stayed: [] };
  await store.write({ put: marked });

  const all = await liveTabs();
  const byId = new Map(all.map((tab) => [tab.tabId, tab]));
  const stayed = new Set<string>();
  for (const tab of marked) {
    const { key, tabId } = tab;
    const live = byId.get(tabId);
    if (!live) continue;
    if (!mayClose(tab, live, all, now())) {
      closing.delete(key);
      stayed.add(key);
      continue;
    }
    closing.add(key);
    // In turn, because a comparison under way may have read this tab before it went.
    const gone = () => void keeper.inTurn(async () => closing.delete(key));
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
  const keys = marked.map((tab) => tab.key);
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
