import { now } from "../chrome/clock";
import { onTimer, setTimer } from "../chrome/timers";
import {
  firstSeen,
  forgetNewVersion,
  ownVersion,
  reloadFor,
  versionOnDisk,
} from "../chrome/updates";

export const NEW_FILES = "new-files";
const MINUTE = 60_000;
// Long enough for the rest of a copy to arrive after its manifest.
const SETTLED_AFTER = 30_000;

async function look(onDisk: () => Promise<string | null>): Promise<void> {
  const version = await onDisk();
  if (version === null) return;
  if (version === ownVersion()) return forgetNewVersion();
  if (now() - (await firstSeen(version, now())) >= SETTLED_AFTER) await reloadFor(version);
}

/** Reloads Layby by itself once its files have been replaced with another version. */
export function watchForNewFiles(onDisk: () => Promise<string | null> = versionOnDisk): void {
  const failed = (error: unknown) => console.error("Layby couldn't look for new files.", error);
  // On the minute, so that Chrome stopping and starting the code never pushes a look back.
  const again = () =>
    void setTimer(NEW_FILES, (Math.floor(now() / MINUTE) + 1) * MINUTE).catch(failed);
  onTimer((name) => {
    if (name !== NEW_FILES) return;
    again();
    look(onDisk).catch(failed);
  });
  again();
}
