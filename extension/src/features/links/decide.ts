import type { Page, Rules } from "@layby/shared";
import type { ProfilesView } from "../../chrome/session";

/** The profile a link from another app is sent to, or null when it stays where it landed. */
export function decide(
  { asked, ...page }: Page & { asked: string },
  rules: Rules,
  { helper, others }: ProfilesView,
): string | null {
  if (helper !== "here") return null;
  const named = (url: string) => rules.settle({ ...page, url }, ["link"]).profile;
  const profile = named(page.url) ?? named(asked);
  return others.some(({ id }) => id === profile) ? profile : null;
}
