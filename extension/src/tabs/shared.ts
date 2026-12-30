import { type Shared, SNOOZE_TIMES } from "@layby/shared";
import { loadSettings, saveSettings } from "../chrome/settings";
import { loadWatch, saveWatch } from "../chrome/watch";
import type { Keeper } from "./keeper";
import type { RestoredPrefs, Undo } from "./saved-tab";

/**
 * Without an undo, one kept for an earlier edit is dropped, because it would bring back a value
 * older than the one replaced here.
 */
async function save(
  { store }: Keeper,
  next: (current: Shared) => Shared,
  undo: Undo | null,
  now: number,
  prefs?: RestoredPrefs,
): Promise<Shared> {
  const earlier = await store.undo();
  let shared: Shared;
  if (undo) await store.write({ undo });
  try {
    const settings = await loadSettings(now);
    shared = next(settings.shared);
    // Before the settings, so that a stop between the two can't let the edit close tabs at once.
    if (shared !== settings.shared) await saveWatch({ ...(await loadWatch(now)), editedAt: now });
    await saveSettings({ ...settings, ...prefs, shared });
  } catch (error) {
    if (undo) await store.write({ undo: earlier }).catch(() => {});
    // The error a full database gives, so that a page hears "not-saved" for both.
    throw new DOMException(String(error), "QuotaExceededError");
  }
  // The settings are saved by now, so a failure here can't be reported as one that changed nothing.
  if (!undo && (earlier?.shared || (prefs && earlier?.prefs))) {
    await store.write({ undo: null }).catch(() => {});
  }
  return shared;
}

/** Saves and sends local edits to shared settings. Only inside `inTurn`. */
export async function saveShared(
  keeper: Keeper,
  next: Shared | null,
  undo: Undo | null,
  now: number,
  prefs?: RestoredPrefs,
): Promise<void> {
  const value = await save(
    keeper,
    (current) => {
      if (!next) return current;
      // Restoring or undoing can bring back a copy that predates these choices.
      const reset = {
        ...next,
        ...(next.closesUnused === undefined &&
          current.closesUnused !== undefined && {
            closesUnused: true,
          }),
        ...(next.closesDuplicates === undefined &&
          current.closesDuplicates !== undefined && {
            closesDuplicates: true,
          }),
        ...(next.otherLink === undefined && current.otherLink !== undefined && { otherLink: null }),
        ...(next.snooze === undefined && current.snooze !== undefined && { snooze: SNOOZE_TIMES }),
      };
      return keeper.profiles?.signed(reset) ?? reset;
    },
    undo,
    now,
    prefs,
  );
  if (next) keeper.profiles?.share(value);
}

/** Saves shared settings that came from another profile. Only inside `inTurn`. */
export async function saveArrived(keeper: Keeper, next: Shared, now: number): Promise<void> {
  const { store } = keeper;
  const earlier = await store.undo();
  if (!earlier?.shared) {
    await save(keeper, () => next, null, now);
    return;
  }
  // Before the value, so that a stop between the two can't leave an undo that would replace it.
  await store.write({ undo: null });
  try {
    await save(keeper, () => next, null, now);
  } catch (error) {
    await store.write({ undo: earlier }).catch(() => {});
    throw error;
  }
}
