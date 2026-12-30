import type { ProfilesView } from "../../chrome/session";

export type Health = "connecting" | "working" | "missing" | "old" | "silent";

export function healthOf({ helper, can }: ProfilesView): Health {
  switch (helper) {
    case "connecting":
      return "connecting";
    case "here":
      return can?.includes("search") ? "working" : "old";
    case "old-helper":
      return "old";
    case "not-installed":
    case "not-allowed":
      return "missing";
    case "stopped":
    case "old-layby":
      return "silent";
  }
}

/** "2.0" from "2.0.0". A helper that says no version is from version 1. */
export const shortVersion = (version = "1.0"): string => version.split(".").slice(0, 2).join(".");

/**
 * How many profiles run this same Layby, when that can be said. Only an open profile is told to
 * reload, so a closed one leaves it unknown, as does a helper that can't tell them.
 */
export function profilesAlike(view: ProfilesView): number | null {
  if (healthOf(view) !== "working" || view.others.length === 0) return null;
  return view.others.every(({ here }) => here) ? view.others.length + 1 : null;
}
