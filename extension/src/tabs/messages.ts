import type { Edit } from "@layby/shared";

export type Ask =
  | { do: "look" }
  | { do: "go"; key: string }
  | { do: "pin"; key: string; pinned: boolean }
  | { do: "keep"; key: string; kept: boolean }
  | { do: "reopen"; key: string; windowId: number }
  | { do: "remove"; key: string }
  | { do: "clear" }
  | { do: "edit"; edit: Edit }
  /** Tries the helper again. */
  | { do: "connect" }
  /** Turns link handling on or off in this profile. */
  | { do: "links"; on: boolean }
  | { do: "snooze"; key: string; until: number }
  /** Opens a snoozed tab now. */
  | { do: "back"; key: string }
  /** The popup was opened. */
  | { do: "seen" }
  | { do: "undo"; id: string };

/** A profile a link rule can name. */
export type OtherName = { id: string; name: string };

export type Problem = "gone" | "moved" | "dragging" | "cannot-open" | "not-saved" | "failed";

export type Answer = { ok: true; undo: string | null } | { ok: false; problem: Problem };
