import type { Settings, Watch } from "@layby/shared";
import { useSyncExternalStore } from "react";
import { onChanged } from "../chrome/changes";
import { now } from "../chrome/clock";
import { loadSettings } from "../chrome/settings";
import { loadWatch } from "../chrome/watch";

export type SettingsView =
  | { status: "loading" }
  | { status: "failed"; retry: () => void }
  | { status: "ready"; settings: Settings; watch: Watch };

// Chrome can leave a call unanswered, which would leave the page loading for good.
const GIVE_UP_MS = 5_000;

const listeners = new Set<() => void>();
let view: SettingsView = { status: "loading" };
let isStale = false;
let isReading = false;
let hasRetried = false;
let stopListening: (() => void) | null = null;

function publish(next: SettingsView): void {
  view = next;
  for (const listener of listeners) listener();
}

async function readOnce(): Promise<SettingsView> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("Chrome gave no answer.")), GIVE_UP_MS);
  });
  try {
    const both = Promise.all([loadSettings(now()), loadWatch(now())]);
    const [settings, watch] = await Promise.race([both, late]);
    return { status: "ready", settings, watch };
  } finally {
    clearTimeout(timer);
  }
}

// One read at a time, so an older answer can't replace a newer one.
async function read(): Promise<void> {
  isStale = true;
  if (isReading) return;
  isReading = true;
  while (isStale) {
    isStale = false;
    try {
      const next = await readOnce();
      hasRetried = false;
      publish(next);
    } catch (error) {
      console.warn("Layby couldn't read its settings.", error);
      if (view.status === "ready") {
        // What's on screen stays, and one more try keeps the change from being lost.
        isStale ||= !hasRetried;
        hasRetried = !hasRetried;
      } else publish({ status: "failed", retry });
    }
  }
  isReading = false;
}

function retry(): void {
  publish({ status: "loading" });
  void read();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!stopListening) {
    stopListening = onChanged((changed) => {
      if (changed === "settings") void read();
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

export function useSettings(): SettingsView {
  // The third reads the same, so a page can be rendered without a browser.
  return useSyncExternalStore(
    subscribe,
    () => view,
    () => view,
  );
}
