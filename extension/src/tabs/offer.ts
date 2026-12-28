import { onChanged } from "../chrome/changes";
import { openStore, type Store } from "../chrome/store";

let store: Promise<Store> | null = null;

/** Calls `over` when the undo with this id can't be used any more. Returns how to stop. */
export function watchUndo(id: string, over: () => void): () => void {
  let isWatching = true;

  async function look(): Promise<void> {
    try {
      const saved = await (await (store ??= openStore())).undo();
      if (isWatching && saved?.id !== id) over();
    } catch (error) {
      store = null;
      console.warn("Layby couldn't check whether Undo still works.", error);
    }
  }

  // A change to the saved undo is announced as one to the closed list.
  const stop = onChanged((changed) => {
    if (changed === "closed") void look();
  });
  void look();
  return () => {
    isWatching = false;
    stop();
  };
}
