import type { Shared } from "@layby/shared";
import {
  type FromHelper,
  type OtherProfile,
  PROTOCOL,
  type SharedCopy,
} from "@layby/shared/protocol";
import { now } from "../chrome/clock";
import { type HelperEnd, type Line, openLine, saveMark } from "../chrome/helper";
import { type HelperState, saveProfiles } from "../chrome/session";
import { loadSettings, saveSettings } from "../chrome/settings";
import { setTimer } from "../chrome/timers";
import type { Keeper } from "../tabs/keeper";
import { saveArrived } from "../tabs/shared";
import { arriving, copyOf } from "./sharing";

export const UNNAMED = "Unnamed profile";
/** The timer that connects again. */
export const RECONNECT = "helper";
const RECONNECT_IN = 60_000;
const WELCOME_WITHIN = 5_000;

export type Profiles = {
  /** Does nothing while connected or connecting. */
  connect(): void;
  /** Adds this profile to an edit's members while there's a helper to send it to. */
  signed(shared: Shared): Shared;
  /** Sends a saved value. Without a helper, the next hello carries it. */
  share(shared: Shared): void;
};

/** `changed` is called after rules from another profile are saved. */
export function createProfiles(keeper: Keeper, changed: () => void): Profiles {
  let state: HelperState | null = null;
  let line: Line | null = null;
  let me = "";
  let waiting: ReturnType<typeof setTimeout> | undefined;

  function show(next: HelperState, others: OtherProfile[] = []): void {
    state = next;
    saveProfiles({ helper: next, others }).catch((error: unknown) => {
      console.error("Layby couldn't save which profiles are there.", error);
    });
  }

  function leave(why: HelperState): void {
    clearTimeout(waiting);
    line?.close();
    line = null;
    show(why);
  }

  function ended(why: HelperEnd): void {
    const hasWorked = state === "here";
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

  function hear(message: FromHelper): void {
    switch (message.type) {
      case "welcome":
        clearTimeout(waiting);
        show("here", message.others);
        if (message.shared) void receive(message.shared);
        break;
      case "others":
        show("here", message.others);
        break;
      case "share":
        void receive(message.shared);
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

  async function open(): Promise<void> {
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
      });
    });
  }

  return {
    connect() {
      if (state === "connecting" || state === "here") return;
      show("connecting");
      open().catch((error: unknown) => {
        console.error("Layby couldn't connect to its helper.", error);
        leave("stopped");
      });
    },
    signed: (shared) =>
      line ? { ...shared, members: [...new Set([...(shared.members ?? []), me])] } : shared,
    share,
  };
}
