import type { Shared } from "@layby/shared";
import { loadSettings, saveSettings } from "../chrome/settings";
import { loadWatch, saveWatch } from "../chrome/watch";
import type { Keeper } from "./keeper";
import type { Undo } from "./saved-tab";

/**
 * Without an undo, one kept for an earlier edit is dropped, because it would bring back a value
 * older than the one replaced here.
 */
async function save(
  { store }: Keeper,
  next: Shared,
  undo: Undo | null,
  now: number,
): Promise<void> {
  const earlier = await store.undo();
  if (undo) await store.write({ undo });
  try {
    const settings = await loadSettings(now);
    // Before the settings, so that a stop between the two can't let the edit close tabs at once.
    await saveWatch({ ...(await loadWatch(now)), editedAt: now });
    await saveSettings({ ...settings, shared: next });
  } catch (error) {
    if (undo) await store.write({ undo: earlier }).catch(() => {});
    // The error a full database gives, so that a page hears "not-saved" for both.
    throw new DOMException(String(error), "QuotaExceededError");
  }
  // The settings are saved by now, so a failure here can't be reported as one that changed nothing.
  if (!undo && earlier?.shared) await store.write({ undo: null }).catch(() => {});
}

/** The one way this profile changes shared settings. Sends them too. Only inside `inTurn`. */
export async function saveShared(
  keeper: Keeper,
  next: Shared,
  undo: Undo | null,
  now: number,
): Promise<void> {
  const value = keeper.profiles?.signed(next) ?? next;
  await save(keeper, value, undo, now);
  keeper.profiles?.share(value);
}

/** Saves shared settings that came from another profile. Only inside `inTurn`. */
export async function saveArrived(keeper: Keeper, next: Shared, now: number): Promise<void> {
  const { store } = keeper;
  const earlier = await store.undo();
  if (!earlier?.shared) return save(keeper, next, null, now);
  // Before the value, so that a stop between the two can't leave an undo that would replace it.
  await store.write({ undo: null });
  try {
    await save(keeper, next, null, now);
  } catch (error) {
    await store.write({ undo: earlier }).catch(() => {});
    throw error;
  }
}
