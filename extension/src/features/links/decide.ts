import type { Page, Rules } from "@layby/shared";
import type { ProfilesView } from "../../chrome/session";

/** `asked` is the address that was clicked. */
type Link = Page & { asked: string };

function namedProfile({ asked, ...page }: Link, rules: Rules): string | null {
  // Empty, because a link is decided before its page has a title, and Chrome may show another.
  const named = (url: string) => rules.settle({ ...page, title: "", url }, ["link"]).profile;
  return named(page.url) ?? named(asked);
}

/** The profile a link from another app is sent to, or null when it stays where it landed. */
export function decide(link: Link, rules: Rules, { helper, others }: ProfilesView): string | null {
  if (helper !== "here") return null;
  const profile = namedProfile(link, rules);
  return others.some(({ id }) => id === profile) ? profile : null;
}
