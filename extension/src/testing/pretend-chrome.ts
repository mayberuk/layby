import type { FromHelper, ToHelper } from "@layby/shared/protocol";
import type { Answer, Card, CardAnswer } from "../tabs/messages";
import { createAction } from "./action";
import { createAlarms } from "./alarms";
import { covered } from "./covered";
import { createDatabase } from "./database";
import { createHelper, type HelperInstall } from "./helper";
import { createPermissions } from "./permissions";
import { createRuntime, drawIcons } from "./runtime";
import { createStorage } from "./storage";
import { createTabs, type PretendTab } from "./tabs";
import { createTimeouts } from "./timeouts";
import { type Call, createWire } from "./wire";

export type { Call, PretendTab };

export type PretendChrome = {
  /** Starts the background code with nothing in memory, then settles. */
  start(background: () => void): Promise<void>;
  /** Waits until Chrome, the database and the code using them have nothing left to do. */
  settle(): Promise<void>;
  /** Moves the clock, firing each timer at its own time. With no background code, timers wait. */
  tick(ms: number): Promise<void>;
  /** The computer sleeps. Timers that fell due meanwhile fire once it wakes. */
  sleep(ms: number): void;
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
  /** Stands for the helper program. It isn't installed to begin with. */
  helper: {
    is(state: HelperInstall): void;
    received(): ToHelper[];
    say(message: FromHelper): Promise<void>;
    end(): Promise<void>;
  };
  update(): Promise<void>;
  /** Layby's version in its manifest, and how often it has reloaded itself. */
  version(to: string): void;
  reloads(): number;
  pageAccess(on: boolean): void;
  refusePageAccess(on: boolean): void;
  /**
   * One result per frame. Null skips a frame, undefined means the script returned no value, and
   * "hung" is a page that never answers.
   */
  frames(tabId: number, results: (boolean | null | undefined)[] | "hung"): void;
  /** The text on the toolbar icon while this tab is in front, or where a tab has none of its own. */
  badge(tabId?: number): string;
  cards(): { tabId: number; card: Card }[];
  cardOn(tabId: number): Card | undefined;
  sendFrom(tabId: number, message: unknown): Promise<unknown>;
  answerCard(tabId: number, answer: CardAnswer): Promise<Answer>;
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
    rewrite(tabId: number, url: string): Promise<void>;
    move(tabId: number, index: number): Promise<void>;
    close(tabId: number): Promise<void>;
    closeWindow(windowId: number): Promise<void>;
    reopenLast(): Promise<number>;
    /** Opens a link behind, as Ctrl-click does. */
    link(fromTabId: number, url: string): Promise<number>;
    group(tabIds: number[], title: string): Promise<void>;
    ungroup(tabId: number): Promise<void>;
    moveGroup(title: string, index: number): Promise<void>;
    renameGroup(title: string, to: string): Promise<void>;
    /** Opens or closes a group. Looking inside makes no tab active. */
    openGroup(title: string, open: boolean): Promise<void>;
    pin(tabId: number, pinned: boolean): Promise<void>;
    sound(tabId: number, on: boolean): Promise<void>;
    /** Presses a keyboard shortcut, by its name in the manifest. */
    command(name: string): Promise<void>;
    /** Clicks a link in another app. `leadsTo` is where the server redirects it. */
    fromApp(
      url: string,
      how?: { leadsTo?: string; windowId?: number; title?: string },
    ): Promise<number>;
    back(tabId: number): Promise<void>;
    bookmark(tabId: number, url: string): Promise<void>;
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

/**
 * Replaces `chrome`, `indexedDB`, `Date.now()`, long timeouts and the `href` of icons until
 * `remove` is called.
 */
export function pretendChrome(
  start: { now?: number; windows?: PretendTab[][] } = {},
): PretendChrome {
  current?.remove();

  let clock = start.now ?? DEFAULT_NOW;
  const now = () => clock;
  const wire = createWire();
  const permissions = createPermissions(wire);
  const windows = start.windows ?? [[{ url: "chrome://newtab/" }]];
  const tabs = createTabs(wire, now, windows, permissions.has);
  const alarms = createAlarms(wire, now);
  const local = createStorage(wire);
  const session = createStorage(wire);
  const runtime = createRuntime(wire);
  const action = createAction(wire, tabs.url);
  const helper = createHelper(wire, runtime.duringError);
  const timeouts = createTimeouts(now);
  let background: "never started" | "running" | "stopped" | "after restart" = "never started";
  wire.onStop(() => {
    background = "stopped";
    timeouts.empty();
  });

  const realNow = Date.now;
  const restoreGlobals = replaceGlobals({
    chrome: covered("chrome", {
      tabs: covered("chrome.tabs", tabs.tabsApi),
      tabGroups: covered("chrome.tabGroups", tabs.groupsApi),
      windows: covered("chrome.windows", tabs.windowsApi),
      alarms: covered("chrome.alarms", alarms.api),
      runtime: covered(
        "chrome.runtime",
        Object.assign(runtime.api, { connectNative: helper.connectNative }),
      ),
      webNavigation: covered("chrome.webNavigation", tabs.navigationApi),
      permissions: covered("chrome.permissions", permissions.api),
      scripting: covered("chrome.scripting", tabs.scriptingApi),
      action: covered("chrome.action", action.actionApi),
      commands: covered("chrome.commands", action.commandsApi),
      storage: covered("chrome.storage", {
        local: covered("chrome.storage.local", local.api),
        session: covered("chrome.storage.session", session.api),
      }),
    }),
    ...createDatabase(wire),
    ...timeouts.globals,
  });
  Date.now = now;
  const stopDrawingIcons = drawIcons();

  /** Fires the next alarm or timeout due by `time`, if there is one. */
  function fireNext(time: number): boolean {
    if (wire.isStopped()) return false;
    const alarm = alarms.due(time);
    const timeout = timeouts.due(time);
    if (alarm && (!timeout || alarm.scheduledTime <= timeout.at)) {
      clock = Math.max(clock, alarm.scheduledTime);
      alarms.fire(alarm);
    } else if (timeout) {
      clock = Math.max(clock, timeout.at);
      timeouts.remove(timeout.id);
      wire.post(timeout.run);
    } else {
      return false;
    }
    return true;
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
      if (before === "never started" && !local.has("settings")) {
        runtime.onInstalled.emit({ reason: "install" });
      }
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
      while (fireNext(until)) await wire.settle();
      clock = until;
    },
    sleep(ms) {
      clock += ms;
      while (fireNext(clock));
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
    helper: {
      is: helper.is,
      received: helper.received,
      say: (message) => byHand(() => helper.say(message)),
      end: () => byHand(() => helper.end()),
    },
    update: () => byHand(() => runtime.onInstalled.emit({ reason: "update" })),
    version: runtime.version,
    reloads: runtime.reloads,
    pageAccess: permissions.set,
    refusePageAccess: permissions.refuse,
    frames: tabs.frames,
    badge: action.badge,
    cards: tabs.cards,
    cardOn: tabs.cardOn,
    sendFrom: (tabId, message) => runtime.sendFrom(tabId, tabs.url(tabId), message),
    async answerCard(tabId, answer) {
      const card = tabs.cardOn(tabId);
      if (!card) throw new Error(`Tab ${tabId} has no card to answer.`);
      const result = await chrome.sendFrom(tabId, { do: "card", key: card.key, answer });
      await wire.settle();
      return result as Answer;
    },
    tabs: tabs.list,
    person: {
      open: (url, how) => byHand(() => tabs.person.open(url, how)),
      openWindow: (urls) => byHand(() => tabs.person.openWindow(urls)),
      go: (tabId) => byHand(() => tabs.person.go(tabId)),
      navigate: (tabId, url, title) => byHand(() => tabs.person.navigate(tabId, url, title)),
      rewrite: (tabId, url) => byHand(() => tabs.person.rewrite(tabId, url)),
      move: (tabId, index) => byHand(() => tabs.person.move(tabId, index)),
      close: (tabId) => byHand(() => tabs.person.close(tabId)),
      closeWindow: (windowId) => byHand(() => tabs.person.closeWindow(windowId)),
      reopenLast: () => byHand(() => tabs.person.reopenLast()),
      link: (fromTabId, url) => byHand(() => tabs.person.link(fromTabId, url)),
      group: (tabIds, title) => byHand(() => tabs.person.group(tabIds, title)),
      ungroup: (tabId) => byHand(() => tabs.person.ungroup(tabId)),
      moveGroup: (title, index) => byHand(() => tabs.person.moveGroup(title, index)),
      renameGroup: (title, to) => byHand(() => tabs.person.renameGroup(title, to)),
      openGroup: (title, open) => byHand(() => tabs.person.openGroup(title, open)),
      pin: (tabId, pinned) => byHand(() => tabs.person.pin(tabId, pinned)),
      sound: (tabId, on) => byHand(() => tabs.person.sound(tabId, on)),
      command: (name) => byHand(() => action.command(name)),
      fromApp: (url, how) => byHand(() => tabs.person.fromApp(url, how)),
      back: (tabId) => byHand(() => tabs.person.back(tabId)),
      bookmark: (tabId, url) => byHand(() => tabs.person.bookmark(tabId, url)),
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
