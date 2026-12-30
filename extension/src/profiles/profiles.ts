import type { Shared } from "@layby/shared";
import {
  type Expected,
  type FromHelper,
  type OtherProfile,
  PROTOCOL,
  type Reason,
  type Result,
  type SharedCopy,
} from "@layby/shared/protocol";
import type { FoundProfile } from "../tabs/messages";
import { now } from "../chrome/clock";
import { type HelperEnd, type Line, openLine, saveMark } from "../chrome/helper";
import { type HelperState, type ProfilesView, saveProfiles } from "../chrome/session";
import { loadSettings, saveSettings } from "../chrome/settings";
import { setTimer, soon } from "../chrome/timers";
import { ownVersion, reloadFor } from "../chrome/updates";
import type { Keeper } from "../tabs/keeper";
import { saveArrived } from "../tabs/shared";
import { findHere, showHere } from "./find";
import { isLater } from "./later";
import { receivePage } from "./receive";
import { arriving, copyOf } from "./sharing";

export const UNNAMED = "Unnamed profile";
/** The timer that connects again. */
export const RECONNECT = "helper";
const RECONNECT_IN = 60_000;
const WELCOME_WITHIN = 5_000;
/** How long a search waits for the other profiles, so the popup can say nothing matched. */
const SEARCH_WITHIN = 2_000;

export type Profiles = {
  /** Does nothing while connected or connecting. */
  connect(): void;
  view(): ProfilesView;
  open(to: string, url: string, reason: Reason): Promise<Result | "no-helper">;
  /** Open tabs in the other profiles that match. Empty without a helper that can search. */
  search(query: string): Promise<FoundProfile[]>;
  /** Brings one of them forward. */
  show(to: string, tab: number): Promise<Result | "no-helper">;
  expected(): Expected[];
  answer(requestId: string, result: "done" | "refused"): void;
  /** Adds this profile to an edit's members while there's a helper to send it to. */
  signed(shared: Shared): Shared;
  /** Sends a saved value. Without a helper, the next hello carries it. */
  share(shared: Shared): void;
};

export function createProfiles(keeper: Keeper, changed: () => void): Profiles {
  let view: ProfilesView | null = null;
  const pending = new Map<string, (result: Result) => void>();
  const expected = new Map<string, Expected>();
  let line: Line | null = null;
  let me = "";
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let about: Pick<ProfilesView, "version" | "can"> = {};
  let searching: { requestId: string; done: (found: FoundProfile[]) => void } | null = null;

  function show(next: HelperState, others: OtherProfile[] = []): void {
    view = { helper: next, others, ...(next === "here" && about) };
    saveProfiles(view).catch((error: unknown) => {
      console.error("Layby couldn't save which profiles are there.", error);
    });
  }

  function endSearch(found: FoundProfile[] = []): void {
    searching?.done(found);
    searching = null;
  }

  function forgetRequests(): void {
    endSearch();
    for (const resolve of pending.values()) resolve("no-answer");
    pending.clear();
    expected.clear();
  }

  /** Without a helper every start ends here, and a round for nothing would follow each one. */
  async function wakeWaiting(isExpecting: boolean): Promise<void> {
    // If the tabs can't be read, the round finds that too, reports it and tries again.
    const isWaiting =
      isExpecting ||
      (await keeper.store.open().then(
        (saved) => saved.some((tab) => tab.arrival),
        () => true,
      ));
    if (isWaiting) changed();
  }

  function leave(why: HelperState): void {
    const wasExpecting = expected.size > 0;
    clearTimeout(waiting);
    line?.close();
    line = null;
    forgetRequests();
    show(why);
    void wakeWaiting(wasExpecting);
  }

  function ended(why: HelperEnd): void {
    const hasWorked = view?.helper === "here";
    leave(why);
    if (!hasWorked) return;
    setTimer(RECONNECT, now() + RECONNECT_IN).catch((error: unknown) => {
      console.error("Layby couldn't set when to connect to its helper again.", error);
    });
  }

  function share(shared: Shared): void {
    line?.send({ type: "share", shared: { changedAt: shared.changedAt, value: shared } });
  }

  async function receive(copy: SharedCopy): Promise<void> {
    try {
      await keeper.inTurn(async () => {
        const at = now();
        const { shared } = await loadSettings(at);
        const next = arriving(copy, shared, me, at);
        if (!next) return;
        await saveArrived(keeper, next.shared, at);
        if (next.isJoined) share(next.shared);
        changed();
      });
    } catch (error) {
      console.error("Layby couldn't save rules from another profile.", error);
    }
  }

  function answer(requestId: string, result: "done" | "refused"): void {
    expected.delete(requestId);
    line?.send({ type: "answer", requestId, result });
  }

  /** Sends an answer only over the line that asked. */
  function reply(work: (send: Line["send"]) => Promise<void>): void {
    const source = line;
    work((message) => {
      if (source && source === line) source.send(message);
    }).catch((error: unknown) => {
      console.error("Layby couldn't answer another profile.", error);
    });
  }

  function ask(send: (source: Line, requestId: string) => void): Promise<Result | "no-helper"> {
    const source = line;
    if (!source || view?.helper !== "here") return Promise.resolve("no-helper" as const);
    return new Promise<Result>((resolve) => {
      const requestId = crypto.randomUUID();
      pending.set(requestId, resolve);
      send(source, requestId);
    });
  }

  function hear(message: FromHelper): void {
    switch (message.type) {
      case "welcome":
        clearTimeout(waiting);
        forgetRequests();
        about = {
          ...(message.version !== undefined && { version: message.version }),
          ...(message.can && { can: message.can }),
        };
        for (const item of message.expect) expected.set(item.requestId, item);
        show("here", message.others);
        if (message.shared) void receive(message.shared);
        void wakeWaiting(expected.size > 0);
        break;
      case "others":
        show("here", message.others);
        void wakeWaiting(expected.size > 0);
        break;
      case "expect": {
        const { requestId, url, from, reason } = message;
        expected.set(requestId, { requestId, url, from, reason });
        changed();
        break;
      }
      case "open": {
        const source = line;
        void keeper.inTurn(async () => {
          if (source !== line) return;
          const result = await receivePage(keeper, message.url, message.reason);
          if (source === line) answer(message.requestId, result);
        });
        break;
      }
      case "answer":
        pending.get(message.requestId)?.(message.result);
        pending.delete(message.requestId);
        break;
      case "share":
        void receive(message.shared);
        break;
      case "find":
        reply(async (send) => {
          const { requestId, query } = message;
          const tabs = await keeper
            .inTurn(() => findHere(keeper, query))
            .catch((error: unknown) => {
              console.error("Layby couldn't search its tabs for another profile.", error);
              return [];
            });
          send({ type: "found", requestId, tabs });
        });
        break;
      case "results":
        if (searching?.requestId === message.requestId) endSearch(message.profiles);
        break;
      case "show":
        reply(async (send) => {
          const result = await showHere(message.tab);
          send({ type: "answer", requestId: message.requestId, result });
        });
        break;
      case "update":
        // In turn, so that no save is halfway.
        if (!isLater(message.version, ownVersion())) break;
        keeper
          .inTurn(() => reloadFor(message.version))
          .catch((error: unknown) => {
            console.error("Layby couldn't reload itself after an update.", error);
          });
        break;
      case "replaced":
        leave("stopped");
        soon(RECONNECT);
        break;
      case "wrong-version":
        leave(message.protocol < PROTOCOL ? "old-helper" : "old-layby");
    }
  }

  async function ownId(): Promise<string> {
    const settings = await loadSettings(now());
    if (settings.profileId !== undefined) return settings.profileId;
    const profileId = crypto.randomUUID();
    await saveSettings({ ...settings, profileId });
    return profileId;
  }

  async function hello(): Promise<void> {
    me = await keeper.inTurn(ownId);
    const mark = crypto.randomUUID();
    // The helper looks for the mark as soon as it starts.
    await saveMark(mark);
    // In turn, so an edit is either in the hello or sent after it.
    await keeper.inTurn(async () => {
      const { shared } = await loadSettings(now());
      line = openLine({ message: hear, end: ended });
      waiting = setTimeout(() => leave("stopped"), WELCOME_WITHIN);
      line.send({
        type: "hello",
        protocol: PROTOCOL,
        profile: { id: me, name: UNNAMED },
        mark,
        shared: copyOf(shared, me),
        version: ownVersion(),
      });
    });
  }

  return {
    connect() {
      if (view?.helper === "connecting" || view?.helper === "here") return;
      show("connecting");
      hello().catch((error: unknown) => {
        console.error("Layby couldn't connect to its helper.", error);
        leave("stopped");
      });
    },
    view: () => view ?? { helper: "connecting", others: [] },
    expected: () => [...expected.values()],
    answer,
    open: (to, url, reason) =>
      ask((source, requestId) => source.send({ type: "open", requestId, to, url, reason })),
    search(typed) {
      const source = line;
      const query = typed.trim().slice(0, 200);
      if (!source || !query || !view?.can?.includes("search")) return Promise.resolve([]);
      endSearch();
      return new Promise((resolve) => {
        const requestId = crypto.randomUUID();
        const timer = setTimeout(() => endSearch(), SEARCH_WITHIN);
        searching = {
          requestId,
          done(found) {
            clearTimeout(timer);
            resolve(found);
          },
        };
        source.send({ type: "search", requestId, query });
      });
    },
    show: (to, tab) =>
      ask((source, requestId) => source.send({ type: "show", requestId, to, tab })),
    signed: (shared) =>
      line ? { ...shared, members: [...new Set([...(shared.members ?? []), me])] } : shared,
    share,
  };
}
