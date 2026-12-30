const PANES = ["closing", "rules", "links", "snooze", "profiles", "more"] as const;
export type Pane = (typeof PANES)[number];

/**
 * The pane an address asks for, or null when it names none. The words after `#` are those the old
 * Rules page took, so links to it still land on what they meant.
 */
export function paneFor(asked: URLSearchParams): Pane | null {
  const named = PANES.find((pane) => pane === asked.get("pane"));
  if (named) return named;
  if (asked.has("helper")) return "profiles";
  if (asked.has("links")) return "links";
  return asked.has("added") || asked.has("rule") || asked.has("tab") ? "rules" : null;
}
