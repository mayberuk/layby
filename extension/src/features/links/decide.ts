import { type Page, type Rule, type Rules, shownAddress } from "@layby/shared";
import type { ProfilesView } from "../../chrome/session";

/** `asked` is the address that was clicked. */
export type Link = Page & { asked: string };

function readable(address: string): string {
  const shown = shownAddress(address);
  try {
    return decodeURI(shown);
  } catch {
    return shown;
  }
}

/** Until a page gives its title, Chrome shows its address without the scheme, perhaps decoded. */
const hasTitle = ({ title, url }: Page) => title !== "" && readable(title) !== readable(url);

function namedProfile({ asked, ...page }: Link, rules: Rules): string | null {
  // A title rule must not match words that are only in the address.
  const title = hasTitle(page) ? page.title : "";
  const named = (url: string) => rules.settle({ ...page, title, url }, ["link"]).profile;
  return named(page.url) ?? named(asked);
}

/** The profile a link from another app is sent to, or null when it stays where it landed. */
export function decide(link: Link, rules: Rules, { helper, others }: ProfilesView): string | null {
  if (helper !== "here") return null;
  const profile = namedProfile(link, rules);
  return others.some(({ id }) => id === profile) ? profile : null;
}

const needsTitle = ({ when, conditions, then }: Rule) =>
  when === "link" &&
  then.profile !== undefined &&
  conditions.some(({ look }) => look === "title" || look === "title-regex");

/** Waits even when another rule already matches, because the title rule may be above it. */
export const waitsForTitle = (link: Link, rules: Rule[]): boolean =>
  !hasTitle(link) && rules.some(needsTitle);
