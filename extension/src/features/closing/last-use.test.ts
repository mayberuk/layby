import { newSettings, newShared } from "@layby/shared";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { ask } from "../../chrome/messages";
import { saveSettings } from "../../chrome/settings";
import { openStore } from "../../chrome/store";
import * as chromeTabs from "../../chrome/tabs";
import background from "../../entrypoints/background";
import { type PretendChrome, pretendChrome } from "../../testing/pretend-chrome";

const NOON = Date.UTC(2026, 11, 29, 12);
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const LIMITS = { dormant: 20 * MINUTE, closed: 2 * HOUR };
const WAITS = [MINUTE, 3 * MINUTE, 19 * MINUTE, 20 * MINUTE, HOUR, 2 * HOUR, 4 * DAY];
const NEW_TAB = "chrome://newtab/";

const RUNS = 3000;
const PARTS = 10;
const STEPS = 5;

type What = keyof typeof LIMITS;
/** "between" is in the middle of what the person does without a pause. */
type When = "starting" | "between" | "settled";

const { unloadTab, groupTabs } = { ...chromeTabs };
let pretend: PretendChrome;
afterEach(() => {
  pretend.remove();
  vi.restoreAllMocks();
});

/** Mulberry32, so that a seed always makes the same run. */
function randomFrom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** Notes the last moment each address appeared, was in front or played, from Chrome's tabs alone. */
function createWatcher() {
  const last = new Map<string, number>();
  const goneAt = new Map<string, number>();
  const playing = new Set<string>();
  let open = new Set<string>();

  function look(when: When = "settled"): void {
    const now = Date.now();
    const tabs = pretend.tabs();
    const here = new Set(tabs.map((tab) => tab.url));
    for (const url of open) if (!here.has(url)) goneAt.set(url, now);
    for (const { url, active } of tabs) {
      const isRestored = when === "starting" && now - (goneAt.get(url) ?? 0) <= 2 * MINUTE;
      const hasAppeared = !open.has(url) && !isRestored;
      // In front for no time at all isn't use, such as beside a tab that is closed and reopened.
      const isInUse = when !== "between" && (active || playing.has(url));
      if (hasAppeared || isInUse) last.set(url, now);
    }
    for (const url of playing) if (!here.has(url)) playing.delete(url);
    open = here;
  }
  return { last, playing, look };
}

/** What went wrong in one random run, and how often Layby acted. */
async function run(seed: number) {
  const random = randomFrom(seed);
  const pick = <T>(from: T[]): T => from[Math.floor(random() * from.length)]!;
  let made = 0;
  const newUrls = (count: number) =>
    Array.from({ length: count }, () => `https://site-${++made}.example/`);
  const { last, playing, look } = createWatcher();
  const steps: string[] = [];
  const wrong: string[] = [];
  const count = { dormant: 0, closed: 0 };

  function check(what: What, tabIds: number[]): void {
    look();
    for (const { tabId, url } of pretend.tabs()) {
      // Restarts can leave several new-tab pages, which their address can't tell apart.
      if (!tabIds.includes(tabId) || url === NEW_TAB) continue;
      count[what]++;
      const unused = Date.now() - (last.get(url) ?? 0);
      if (unused >= LIMITS[what]) continue;
      const said = `${url} was ${what} ${unused / MINUTE} minutes after its last use`;
      wrong.push([`seed ${seed}: ${said}`, ...steps].join("\n  "));
    }
  }
  vi.spyOn(chromeTabs, "unloadTab").mockImplementation((tabId) => {
    check("closed", [tabId]);
    return unloadTab(tabId);
  });
  vi.spyOn(chromeTabs, "groupTabs").mockImplementation((tabIds, into) => {
    check("dormant", tabIds);
    return groupTabs(tabIds, into);
  });

  /** Does these without a pause, looking after each one, before Layby can close what came back. */
  async function byHand(...acts: (() => Promise<unknown>)[]): Promise<void> {
    look();
    const done = acts.map((act) => {
      const each = act().catch(() => {});
      look("between");
      return each;
    });
    await Promise.all(done);
    look();
  }
  const { person } = (pretend = pretendChrome({
    now: NOON,
    windows: [newUrls(4), newUrls(3)].map((urls) =>
      urls.map((url) => {
        const audible = random() < 0.15;
        if (audible) playing.add(url);
        return { url, audible, lastAccessed: NOON - pick(WAITS) };
      }),
    ),
  }));
  pretend.pageAccess(true);
  const start = () => pretend.start(() => background.main());
  const reopenLast = () => person.reopenLast();
  await saveSettings({
    ...newSettings(NOON - 30 * DAY),
    shared: { ...newShared(), dormantAfter: LIMITS.dormant, closeAfter: LIMITS.closed },
  });
  await start();
  look();

  // One or the other, because both could bring the same tab back twice.
  const isReopenedByLayby = random() < 0.3;

  async function restart(): Promise<void> {
    const tabs = pretend.tabs();
    const { windowId } = pick(tabs);
    const hasOther = tabs.some((tab) => tab.windowId !== windowId);
    const [hasQuit, restore] = [random() < 0.8, random() < 0.8];
    const isReopened = hasOther && !isReopenedByLayby && random() < 0.5;
    const wait = pick([0, MINUTE, 3 * MINUTE, 4 * DAY]);
    steps.push(`${hasQuit ? "quit" : "crash"} and start ${wait / MINUTE} minutes later`);
    steps.push(`  with restore ${restore}, and a window closed just before: ${isReopened}`);
    if (isReopened) await byHand(() => person.closeWindow(windowId));
    look();
    if (hasQuit) pretend.quit();
    pretend.stop();
    await pretend.tick(wait);
    await pretend.restart({ restore });
    playing.clear();
    look("starting");
    if (isReopened) {
      const reopening = reopenLast().catch(() => {});
      look("starting");
      await reopening;
    }
    await start();
    look();
  }

  async function reopen(): Promise<void> {
    if (!isReopenedByLayby) {
      const times = pick([1, 2, 3]);
      steps.push(`reopen ${times}`);
      return byHand(...Array.from({ length: times }, () => reopenLast));
    }
    const [tab] = await (await openStore()).closed();
    const [here] = pretend.tabs();
    if (!tab || !here) return;
    steps.push(`Layby reopens ${tab.url}`);
    await ask({ do: "reopen", key: tab.key, windowId: here.windowId });
    await pretend.settle();
    look();
  }

  async function clear(): Promise<void> {
    steps.push("clear all");
    await ask({ do: "clear" });
    await pretend.settle();
  }

  async function step(): Promise<void> {
    const kind = random();
    if (kind < 0.35) {
      const wait = pick(WAITS);
      steps.push(`${wait / MINUTE} minutes`);
      look();
      await pretend.tick(wait);
      return look();
    }
    if (kind < 0.55) return reopen();
    if (kind < 0.58) return clear();
    const tabs = pretend.tabs();
    if (tabs.length === 0) {
      const urls = newUrls(2);
      steps.push(`open a window with ${urls.join(" and ")}`);
      return byHand(() => person.openWindow(urls));
    }
    if (kind < 0.7) return restart();
    const { tabId, url, windowId } = pick(tabs);
    if (kind < 0.78) {
      steps.push(`close the window of ${url}`);
      await byHand(() => person.closeWindow(windowId));
      if (random() < 0.5) await clear();
      return;
    }
    if (kind < 0.85) {
      const first = tabs.findIndex((tab) => tab.tabId === tabId);
      const some = tabs.slice(first, first + pick([1, 2, 3]));
      const isReopened = !isReopenedByLayby && random() < 0.5;
      const urls = some.map((tab) => tab.url).join(" and ");
      steps.push(`close ${urls}${isReopened ? ", and reopen them at once" : ""}`);
      const closings = some.map((tab) => () => person.close(tab.tabId));
      return byHand(...closings, ...(isReopened ? some.map(() => reopenLast) : []));
    }
    if (kind < 0.89) {
      const [opened = ""] = newUrls(1);
      const active = random() < 0.5;
      steps.push(`open ${opened} ${active ? "in front" : "behind"}`);
      return byHand(() => person.open(opened, { windowId, active }));
    }
    if (kind < 0.94) {
      steps.push(`go to ${url}`);
      return byHand(() => person.go(tabId));
    }
    const on = !playing.has(url);
    steps.push(`${on ? "start" : "stop"} the sound in ${url}`);
    look();
    if (on) playing.add(url);
    else playing.delete(url);
    return byHand(() => person.sound(tabId, on));
  }

  for (let left = STEPS; left > 0; left--) await step();
  pretend.remove();
  return { wrong, count };
}

const parts = Array.from({ length: PARTS }, (_, part) => (part * RUNS) / PARTS + 1);

test.each(parts)(
  "no tab closes or goes dormant sooner than its limit after it was last used, from seed %i",
  async (first) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const wrong: string[] = [];
    const count = { dormant: 0, closed: 0 };
    for (let seed = first; seed < first + RUNS / PARTS; seed++) {
      const ran = await run(seed);
      wrong.push(...ran.wrong);
      count.dormant += ran.count.dormant;
      count.closed += ran.count.closed;
    }
    expect(wrong.slice(0, 3)).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
    expect(count.dormant).toBeGreaterThan(300);
    expect(count.closed).toBeGreaterThan(300);
  },
  60_000,
);
