import type { Shared } from "@layby/shared";
import { loadSettings, saveSettings } from "../chrome/settings";
import { loadWatch, saveWatch } from "../chrome/watch";
import type { Keeper } from "./keeper";
import type { Undo } from "./saved-tab";

/**
 * The one way shared settings change. Only inside `inTurn`. Without an undo, one kept for an
 * earlier edit is dropped, because it would bring back a value older than the one replaced here.
 */
export async function saveShared(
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
