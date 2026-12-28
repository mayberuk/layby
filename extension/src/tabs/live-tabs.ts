import { type Changed, onChanged } from "../chrome/changes";
import { ask } from "../chrome/messages";
import { openStore, type Store } from "../chrome/store";
import { currentTabId } from "../chrome/tabs";
import type { ClosedTab } from "./saved-tab";
import type { TabsView } from "./useTabs";

export type LiveTabs = {
  subscribe: (listener: () => void) => () => void;
  /** As `subscribe`, and keeps the closed list read for as long as it lasts. */
  subscribeClosed: (listener: () => void) => () => void;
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
  let isReading = false;
  let store: Store | null = null;
  let stopListening: (() => void) | null = null;

  function publish(): void {
    for (const listener of listeners) listener();
  }

  function reread(...changed: Changed[]): void {
    for (const each of changed) stale.add(each);
    void read();
  }

  function retry(): void {
    view = { status: "loading" };
    publish();
    reread("open", "closed");
  }

  // Returns what it read, so that a read already given up on changes nothing.
  async function readOnce(changed: ReadonlySet<Changed>) {
    store ??= await openStore();
    const known = view.status === "ready" ? view : null;
    const [open, current] =
      !known || changed.has("open")
        ? await Promise.all([store.open(), currentTabId()])
        : [known.open, known.currentTabId];
    let closedCount = known?.closedCount ?? 0;
    let list: ClosedTab[] | null = null;
    if (!known || changed.has("closed")) {
      if (wanting > 0) list = await store.closed();
      closedCount = list?.length ?? (await store.closedCount());
    }
    const next: TabsView = { status: "ready", open, closedCount, currentTabId: current };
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
        if (list && wanting > 0) closed = list;
      } catch (error) {
        console.warn("Layby couldn't read its records.", error);
        // A failed refresh keeps what's on screen.
        if (view.status === "ready" && (wanting === 0 || closed)) continue;
        view = { status: "failed", retry };
      }
      publish();
    }
    isReading = false;
  }

  function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    if (!stopListening) {
      stopListening = onChanged((changed) => reread(changed));
      reread("open", "closed");
      void ask({ do: "look" });
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size > 0) return;
      stopListening?.();
      stopListening = null;
    };
  }

  function subscribeClosed(listener: () => void): () => void {
    const wasListening = stopListening !== null;
    wanting++;
    const unsubscribe = subscribe(listener);
    if (wasListening) reread("closed");
    return () => {
      unsubscribe();
      wanting--;
      if (wanting === 0) closed = null;
    };
  }

  return { subscribe, subscribeClosed, view: () => view, closed: () => closed };
}
