import { type Changed, onChanged } from "../chrome/changes";
import { ask } from "../chrome/messages";
import { openStore, type Store } from "../chrome/store";
import { currentTabId, liveTabs } from "../chrome/tabs";
import { duplicateKeys } from "./closing";
import type { ClosedTab } from "./saved-tab";
import type { TabsView } from "./useTabs";

export type LiveTabs = {
  subscribe: (listener: () => void) => () => void;
  /** As `subscribe`, and keeps the closed list read for as long as it lasts. */
  subscribeClosed: (listener: () => void) => () => void;
  /** As `subscribeClosed`, but a failed read of the closed list doesn't make the view failed. */
  subscribeOptionalClosed: (listener: () => void) => () => void;
  view: () => TabsView;
  closed: () => ClosedTab[] | null;
};

// Chrome can leave a call unanswered, which would leave the popup loading for good.
const GIVE_UP_MS = 5_000;

function answered<T>(call: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Chrome gave no answer.")), GIVE_UP_MS);
    void call.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

export function createLiveTabs(): LiveTabs {
  const listeners = new Set<() => void>();
  const stale = new Set<Changed>();
  let view: TabsView = { status: "loading" };
  let closed: ClosedTab[] | null = null;
  let wanting = 0;
  /** Those of `wanting` that can't do without the list. */
  let needing = 0;
  let isReading = false;
  let hasRetried = false;
  let store: Store | null = null;
  let looked = Promise.resolve(true);
  let stopListening: (() => void) | null = null;

  function publish(): void {
    for (const listener of listeners) listener();
  }

  function reread(...changed: Changed[]): void {
    for (const each of changed) stale.add(each);
    void read();
  }

  // Asks the background code to record the tabs Chrome has now.
  function look(): void {
    looked = ask({ do: "look" }).then((answer) => answer.ok);
  }

  function retry(): void {
    view = { status: "loading" };
    publish();
    look();
    reread("open", "closed");
  }

  // Returns what it read, so that a read already given up on changes nothing.
  async function readOnce(changed: ReadonlySet<Changed>) {
    const records = (store ??= await openStore());
    const known = view.status === "ready" ? view : null;
    // Older records would otherwise pass for the tabs Chrome has now.
    if (!known && !(await looked)) throw new Error("Chrome's tabs couldn't be recorded.");
    const [open, current, duplicates] =
      !known || changed.has("open")
        ? await Promise.all([records.open(), currentTabId(), liveTabs()]).then(
            ([saved, current, live]) => [saved, current, duplicateKeys(saved, live)] as const,
          )
        : [known.open, known.currentTabId, known.duplicates];
    let closedCount = known?.closedCount ?? 0;
    let list: ClosedTab[] | null = null;
    let snoozed = known?.snoozed ?? [];
    // A change to the snoozed tabs is announced as one to the closed list.
    if (!known || changed.has("closed")) {
      snoozed = await records.snoozed();
      if (wanting > 0) list = await records.closed();
      closedCount = list?.length ?? (await records.closedCount());
    }
    const next: TabsView = {
      status: "ready",
      open,
      duplicates,
      closedCount,
      snoozed,
      currentTabId: current,
    };
    return { next, list };
  }

  // One read at a time, so an older answer can't replace a newer one.
  async function read(): Promise<void> {
    if (isReading) return;
    isReading = true;
    while (stale.size > 0) {
      const changed = new Set(stale);
      stale.clear();
      try {
        const { next, list } = await answered(readOnce(changed));
        view = next;
        hasRetried = false;
        if (list && wanting > 0) closed = list;
      } catch (error) {
        console.warn("Layby couldn't read its records.", error);
        // The connection may have closed for good, so the next read opens a new one.
        store = null;
        // A failed refresh keeps what's on screen, and is tried once more so its change isn't lost.
        if (view.status === "ready" && (needing === 0 || closed)) {
          if (!hasRetried) for (const each of changed) stale.add(each);
          hasRetried = !hasRetried;
          continue;
        }
        view = { status: "failed", retry };
      }
      publish();
    }
    isReading = false;
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    if (!stopListening) {
      stopListening = onChanged((changed) => {
        if (changed !== "settings") reread(changed);
      });
      look();
      reread("open", "closed");
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size > 0) return;
      stopListening?.();
      stopListening = null;
    };
  }

  const keepingClosed = (need: 0 | 1) => (listener: () => void) => {
    const wasListening = stopListening !== null;
    wanting++;
    needing += need;
    const unsubscribe = subscribe(listener);
    if (wasListening) reread("closed");
    return () => {
      unsubscribe();
      wanting--;
      needing -= need;
      if (wanting === 0) closed = null;
    };
  };

  return {
    subscribe,
    subscribeClosed: keepingClosed(1),
    subscribeOptionalClosed: keepingClosed(0),
    view: () => view,
    closed: () => closed,
  };
}
