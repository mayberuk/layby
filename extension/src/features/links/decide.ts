import type { Page, Rules } from "@layby/shared";
import type { OtherProfile } from "@layby/shared/protocol";
import type { ProfilesView } from "../../chrome/session";
import type { ClosedTab, OpenTab } from "../../tabs/saved-tab";

/** `asked` is the address that was clicked. */
type Link = Page & { asked: string };

export type Fate =
  | { do: "leave" }
  | { do: "send"; to: string }
  /** Goes to the tab with this key, which already shows the page. */
  | { do: "go"; key: string; closedUrl?: string }
  /** Asks "Wrong profile?", offering this one first. */
  | { do: "ask"; to: string };

export type Given = {
  rules: Rules;
  view: ProfilesView;
  /** This profile's id. */
  me: string | undefined;
  /** The other tabs the link may lead to. */
  open: Pick<OpenTab, "key" | "url" | "lastUsed">[];
  /** The profile this site last went to. */
  lastSent: string | null;
  /** Chrome had just started, so this may be a start page. */
  isStarting: boolean;
  /** The profile that links no rule covers open in. */
  otherLink?: string;
  /** False when the person never wants "Wrong profile?". */
  asks: boolean;
};

function namedProfile({ asked, ...page }: Link, rules: Rules): string | null {
  const named = (url: string) => rules.settle({ ...page, url }, ["link"]).profile;
  return named(page.url) ?? named(asked);
}

/** The tab with this whole address that was used last. */
const openAt = (url: string, open: Given["open"]) =>
  open.filter((tab) => tab.url === url).toSorted((a, b) => b.lastUsed - a.lastUsed)[0];

export function decide(link: Link, given: Given): Fate {
  const { rules, view, me, open, lastSent, isStarting, otherLink, asks } = given;
  const others = view.helper === "here" ? view.others : [];
  const isKnown = (id: string | null) => others.some((other) => other.id === id);

  const profile = namedProfile(link, rules);
  if (profile !== null && isKnown(profile)) return { do: "send", to: profile };
  const clicked = openAt(link.asked, open);
  const same = openAt(link.url, open) ?? clicked;
  if (same) {
    return clicked
      ? { do: "go", key: same.key }
      : { do: "go", key: same.key, closedUrl: link.asked };
  }
  if (profile === null && otherLink !== undefined && isKnown(otherLink) && !isStarting) {
    return { do: "send", to: otherLink };
  }
  const [first] = others;
  if ((profile !== null && profile === me) || isStarting || !first || !asks) return { do: "leave" };
  return { do: "ask", to: lastSent !== null && isKnown(lastSent) ? lastSent : first.id };
}

const siteOf = (url: string) => (URL.canParse(url) ? new URL(url).hostname : null);

/** Where the newest tab of this site went, of the profiles still there. `closed` is newest first. */
export function lastSentTo(
  url: string,
  closed: ClosedTab[],
  others: OtherProfile[],
): string | null {
  const known = new Set(others.map(({ id }) => id));
  for (const { why, url: address } of closed) {
    if (why.kind === "moved" && known.has(why.to) && siteOf(address) === siteOf(url)) return why.to;
  }
  return null;
}
