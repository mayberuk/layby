import { type Page, type Rule, type Rules, shownAddress } from "@layby/shared";
import type { ProfilesView } from "../../chrome/session";

/** `asked` is the address that was clicked. */
export type Link = Page & { asked: string };

function namedProfile({ asked, ...page }: Link, rules: Rules): string | null {
  const named = (url: string) => rules.settle({ ...page, url }, ["link"]).profile;
  return named(page.url) ?? named(asked);
}

/** The profile a link from another app is sent to, or null when it stays where it landed. */
export function decide(link: Link, rules: Rules, { helper, others }: ProfilesView): string | null {
  if (helper !== "here") return null;
  const profile = namedProfile(link, rules);
  return others.some(({ id }) => id === profile) ? profile : null;
}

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

const needsTitle = ({ when, conditions, then }: Rule) =>
  when === "link" &&
  then.profile !== undefined &&
  conditions.some(({ look }) => look === "title" || look === "title-regex");

/** Whether no rule names a profile yet, but one could once the page has its title. */
export const waitsForTitle = (link: Link, rules: Rules, all: Rule[]): boolean =>
  !hasTitle(link) && all.some(needsTitle) && namedProfile(link, rules) === null;
