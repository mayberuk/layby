export type Ask =
  | { do: "look" }
  | { do: "go"; key: string }
  | { do: "pin"; key: string; pinned: boolean }
  | { do: "reopen"; key: string; windowId: number }
  | { do: "remove"; key: string }
  | { do: "clear" }
  | { do: "undo"; id: string };

export type Problem = "gone" | "dragging" | "cannot-open" | "not-saved" | "failed";

export type Answer = { ok: true; undo: string | null } | { ok: false; problem: Problem };
