import type { HelperState } from "../../chrome/session";

export type LinksStep = "off" | "helper" | "on" | "lost";

/** `helper` is its last answer, so it is "connecting" only before the first one. */
export function linksStep(linksOn: boolean, helper: HelperState, isPressed: boolean): LinksStep {
  const isMissing = helper !== "here" && helper !== "connecting";
  if (linksOn) return isMissing ? "lost" : "on";
  return isPressed && isMissing ? "helper" : "off";
}
