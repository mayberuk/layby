import { useSyncExternalStore } from "react";
import { onChanged } from "../chrome/changes";
import { loadProfiles, type ProfilesView } from "../chrome/session";

const listeners = new Set<() => void>();
let view: ProfilesView = { helper: "connecting", others: [] };
let isStale = false;
let isReading = false;
let stopListening: (() => void) | null = null;

// One read at a time, so an older answer can't replace a newer one.
async function read(): Promise<void> {
  isStale = true;
  if (isReading) return;
  isReading = true;
  while (isStale) {
    isStale = false;
    try {
      view = await loadProfiles();
      for (const listener of listeners) listener();
    } catch (error) {
      console.warn("Layby couldn't read which profiles are there.", error);
    }
  }
  isReading = false;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!stopListening) {
    stopListening = onChanged((changed) => {
      if (changed === "profiles") void read();
    });
    void read();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopListening?.();
    stopListening = null;
  };
}

export function useProfiles(): ProfilesView {
  return useSyncExternalStore(subscribe, () => view);
}
