import type { Edit, Rule, RuleGroup, Settings, Shared } from "@layby/shared";
import type { RestoredPrefs } from "./saved-tab";

export type Ask =
  | { do: "look" }
  | { do: "move"; key: string; to: string }
  | { do: "close-waiting" }
  | { do: "keep-waiting" }
  | { do: "card"; key: string; answer: CardAnswer }
  | { do: "begin"; rules: { rule: Rule; group?: RuleGroup }[] }
  | { do: "go"; key: string }
  | { do: "pin"; key: string; pinned: boolean }
  | { do: "keep"; key: string; kept: boolean }
  | { do: "reopen"; key: string; windowId: number }
  | { do: "remove"; key: string }
  | { do: "clear" }
  | { do: "edit"; edit: Edit }
  | { do: "restore"; shared: Shared; prefs: RestoredPrefs }
  /** Settings about this profile alone. */
  | { do: "prefer"; prefs: Partial<Pick<Settings, "ask" | "findable" | "installedAt">> }
  /** Tries the helper again. */
  | { do: "connect" }
  /** Turns link handling on or off in this profile. */
  | { do: "links"; on: boolean }
  | { do: "snooze"; key: string; until: number }
  /** Opens a snoozed tab now. */
  | { do: "back"; key: string }
  /** The popup was opened. */
  | { do: "seen" }
  | { do: "undo"; id: string }
  /** Looks for open tabs in other profiles. */
  | { do: "search"; query: string }
  /** Brings a tab that was found forward in its own profile. */
  | { do: "show"; to: string; tab: number };

export type FoundProfile = {
  id: string;
  name: string;
  tabs: { tab: number; title: string; url: string }[];
};

/** A profile a link rule can name. */
export type OtherName = { id: string; name: string };

export type CardAnswer =
  | { move: string }
  | "always"
  | "once"
  | "edit-rule"
  | "another-copy"
  | "gone";

export type Card = { key: string } & (
  | { kind: "wrong"; here: string; others: OtherName[]; to: string; stays: boolean }
  | { kind: "moved"; here: string }
  | { kind: "rule-saved"; here: string }
  | { kind: "open-already" }
);

export type Problem =
  | "gone"
  | "moved"
  | "dragging"
  | "cannot-open"
  | "not-saved"
  | "failed"
  | "no-helper"
  | "no-answer"
  | "refused"
  | "last-tab"
  | "changed";

export type Answer =
  | { ok: true; undo: string | null; partial?: true; found?: FoundProfile[] }
  | { ok: false; problem: Problem };
