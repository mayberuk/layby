import { createAlarms } from "./alarms";
import { covered } from "./covered";
import { createDatabase } from "./database";
import { createRuntime, drawIcons } from "./runtime";
import { createStorage } from "./storage";
import { createTabs, type PretendTab } from "./tabs";
import { type Call, createWire } from "./wire";

export type { Call, PretendTab };

export type PretendChrome = {
  /** Starts the background code with nothing in memory, then settles. */
  start(background: () => void): Promise<void>;
  /** Waits until Chrome, the database and the code using them have nothing left to do. */
  settle(): Promise<void>;
  /** Moves the clock, firing each timer at its own time. With no background code, timers wait. */
  tick(ms: number): Promise<void>;
  stop(): void;
  /** Stops the background code the next time it makes this call. */
  stopAt(call: Call, when: "before" | "after"): void;
  /** Refuses one call of this kind: the next one, or the one that follows `after` others. */
  fail(call: Call, message?: string, after?: number): void;
  drag(on: boolean): void;
  asksBeforeLeaving(tabId: number): void;
  answerLeaving(tabId: number, leave: boolean): Promise<void>;
  /** Chrome begins to quit. The background code runs on until `restart`. */
  quit(): void;
  /** Opens Chrome again, after a crash if it hadn't quit. Call `start` afterwards. */
  restart(how: { restore: boolean }): Promise<void>;
  tabs(): {
    tabId: number;
    windowId: number;
    url: string;
    pinned: boolean;
    active: boolean;
    group: string | null;
  }[];
  /** What a person does by hand. Each one settles before it finishes. */
  person: {
    open(url: string, how?: { windowId?: number; active?: boolean }): Promise<number>;
    openWindow(urls: string[]): Promise<number>;
    go(tabId: number): Promise<void>;
    navigate(tabId: number, url: string, title?: string): Promise<void>;
    move(tabId: number, index: number): Promise<void>;
    close(tabId: number): Promise<void>;
    closeWindow(windowId: number): Promise<void>;
    reopenLast(): Promise<number>;
  };
  /** Puts the real globals back. */
  remove(): void;
};

/** Tuesday 29 December 2026, 14:10 UTC. */
const DEFAULT_NOW = Date.UTC(2026, 11, 29, 14, 10);

let current: PretendChrome | null = null;

function replaceGlobals(replacements: Record<string, unknown>): () => void {
  const before = Object.keys(replacements).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  for (const [name, value] of Object.entries(replacements)) {
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
  return () => {
    for (const [name, descriptor] of before) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    }
  };
}

/** Replaces `chrome`, `indexedDB`, `Date.now()` and the `href` of icons until `remove` is called. */
export function pretendChrome(
  start: { now?: number; windows?: PretendTab[][] } = {},
): PretendChrome {
  current?.remove();

  let clock = start.now ?? DEFAULT_NOW;
  const now = () => clock;
  const wire = createWire();
  const tabs = createTabs(wire, now, start.windows ?? [[{ url: "chrome://newtab/" }]]);
  const alarms = createAlarms(wire, now);
  const local = createStorage(wire);
  const session = createStorage(wire);
  const runtime = createRuntime(wire);
  let background: "never started" | "running" | "stopped" | "after restart" = "never started";
  wire.onStop(() => {
    background = "stopped";
  });

  const realNow = Date.now;
  const restoreGlobals = replaceGlobals({
    chrome: covered("chrome", {
      tabs: covered("chrome.tabs", tabs.tabsApi),
      tabGroups: covered("chrome.tabGroups", tabs.groupsApi),
      windows: covered("chrome.windows", tabs.windowsApi),
      alarms: covered("chrome.alarms", alarms.api),
      runtime: covered("chrome.runtime", runtime.api),
      storage: covered("chrome.storage", {
        local: covered("chrome.storage.local", local.api),
        session: covered("chrome.storage.session", session.api),
      }),
    }),
    ...createDatabase(wire),
  });
  Date.now = now;
  const stopDrawingIcons = drawIcons();

  async function fireUntil(time: number): Promise<void> {
    for (;;) {
      const alarm = wire.isStopped() ? undefined : alarms.due(time);
      if (!alarm) return;
      clock = Math.max(clock, alarm.scheduledTime);
      alarms.fire(alarm);
      await wire.settle();
    }
  }

  async function byHand<T>(act: () => T): Promise<T> {
    const result = act();
    await wire.settle();
    return result;
  }

  const chrome: PretendChrome = {
    async start(code) {
      if (background === "running") wire.stop();
      await wire.settle();
      const before = background;
      if (wire.isStopped()) wire.begin();
      background = "running";
      if (before === "never started") runtime.onInstalled.emit({ reason: "install" });
      if (before === "after restart") runtime.onStartup.emit();
      // Before the code runs, as in Chrome, so a listener added after an `await` misses them.
      for (let late = alarms.due(clock); late; late = alarms.due(clock)) alarms.fire(late);
      code();
      await wire.settle();
    },
    settle: () => wire.settle(),
    async tick(ms) {
      const until = clock + ms;
      await wire.settle();
      await fireUntil(until);
      clock = until;
    },
    stop: () => wire.stop(),
    stopAt: wire.stopAt,
    fail: (call, message = `Chrome refused ${call}.`, after = 0) => wire.fail(call, message, after),
    drag: tabs.drag,
    asksBeforeLeaving: tabs.asksBeforeLeaving,
    answerLeaving: (tabId, leave) => byHand(() => tabs.answerLeaving(tabId, leave)),
    quit: () => tabs.quit(),
    async restart({ restore }) {
      wire.stop();
      await wire.settle();
      background = "after restart";
      tabs.restart(restore);
      session.empty();
    },
    tabs: tabs.list,
    person: {
      open: (url, how) => byHand(() => tabs.person.open(url, how)),
      openWindow: (urls) => byHand(() => tabs.person.openWindow(urls)),
      go: (tabId) => byHand(() => tabs.person.go(tabId)),
      navigate: (tabId, url, title) => byHand(() => tabs.person.navigate(tabId, url, title)),
      move: (tabId, index) => byHand(() => tabs.person.move(tabId, index)),
      close: (tabId) => byHand(() => tabs.person.close(tabId)),
      closeWindow: (windowId) => byHand(() => tabs.person.closeWindow(windowId)),
      reopenLast: () => byHand(() => tabs.person.reopenLast()),
    },
    remove() {
      if (current !== chrome) return;
      current = null;
      wire.stop();
      restoreGlobals();
      Date.now = realNow;
      stopDrawingIcons();
    },
  };
  current = chrome;
  return chrome;
}
