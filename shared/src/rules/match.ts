import type { Condition, Rule, RuleGroup, Shared, Then } from "../settings";
import { shownAddress } from "./address";
import { readPattern } from "./pattern";

export type Page = { url: string; title: string; fromApp?: boolean };

export type Outcome = {
  group: RuleGroup | null;
  pin: boolean;
  place: "start" | "end" | null;
  /** Undefined when no rule sets it, and null for never. */
  close: number | null | undefined;
  profile: string | null;
  /** The id of the rule that decided each action. */
  by: Partial<Record<keyof Then, string>>;
  /** Every matching rule that says something about the tab, highest first. */
  matched: string[];
};

export type Rules = {
  matches(ruleId: string, page: Page): boolean;
  /**
   * Settles each action alone. Kinds are checked in the order given, and by default link rules come
   * first for a tab from another app, while link handling is on.
   */
  settle(page: Page, kinds?: Rule["when"][]): Outcome;
};

function hostName(url: string): string {
  const authority = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(url)?.[1] ?? "";
  return authority
    .slice(authority.lastIndexOf("@") + 1)
    .replace(/:\d*$/, "")
    .toLowerCase();
}

// Not a regular expression, which can take far too long with many stars.
function isLike(address: string, [first = "", ...rest]: string[]): boolean {
  const last = rest.pop();
  if (last === undefined) return address === first;
  if (!address.startsWith(first)) return false;
  let from = first.length;
  for (const piece of rest) {
    const found = address.indexOf(piece, from);
    if (found < 0) return false;
    from = found + piece.length;
  }
  return address.length - last.length >= from && address.endsWith(last);
}

function reader({ look, value }: Condition): (page: Page) => boolean {
  const wanted = value.trim().toLowerCase();
  if (!wanted) return () => false;
  if (look === "site") return (page) => hostName(page.url) === wanted;
  if (look === "title") return (page) => page.title.toLowerCase().includes(wanted);
  if (look === "address") {
    const pieces = (/^https?:\/\//.test(wanted) ? shownAddress(wanted) : wanted).split("*");
    return (page) => {
      const address = shownAddress(page.url).toLowerCase();
      // A site's home page is shown without its slash, but "site/*" still means it.
      return isLike(address, pieces) || (!address.includes("/") && isLike(`${address}/`, pieces));
    };
  }
  // Not lower-cased, because \D and \d mean different things.
  const pattern = readPattern(value.trim());
  if (!pattern.ok) return () => false;
  const field = look === "title-regex" ? "title" : "url";
  return (page) => pattern.test(page[field]);
}

// A link rule that only names a profile has done its work once the tab is there.
const saysSomething = ({ when, then }: Rule) =>
  when !== "link" ||
  Object.entries(then).some(([action, value]) => action !== "profile" && value !== undefined);

export function readRules(shared: Shared, linksOn = false): Rules {
  const groups = new Map(shared.groups.map((group) => [group.id, group]));
  const read = shared.rules.map((rule) => {
    const tests = rule.conditions.map((condition) =>
      // A link is decided before its page has a title, so a later title can't change the answer.
      rule.when === "link" && (condition.look === "title" || condition.look === "title-regex")
        ? () => false
        : reader(condition),
    );
    const hits = (page: Page) =>
      tests.length > 0 &&
      (rule.any ? tests.some((test) => test(page)) : tests.every((test) => test(page)));
    return { rule, hits };
  });
  const byId = new Map(read.map((one) => [one.rule.id, one]));
  return {
    matches: (ruleId, page) => byId.get(ruleId)?.hits(page) ?? false,
    settle(page, kinds = linksOn && page.fromApp ? ["link", "tab"] : ["tab"]) {
      const matching = kinds.flatMap((kind) =>
        read.filter(({ rule, hits }) => rule.when === kind && hits(page)).map(({ rule }) => rule),
      );
      const by: Outcome["by"] = {};
      const take = <Action extends keyof Then>(action: Action): Then[Action] => {
        const winner = matching.find(({ then }) =>
          action === "group" ? groups.has(then.group ?? "") : then[action] !== undefined,
        );
        if (winner) by[action] = winner.id;
        return winner?.then[action];
      };
      const pin = take("pin") ?? false;
      // Pinned tabs sit outside groups and never close, so those actions aren't taken.
      return {
        group: pin ? null : (groups.get(take("group") ?? "") ?? null),
        pin,
        place: pin ? null : (take("place") ?? null),
        close: pin ? undefined : take("close"),
        profile: take("profile") ?? null,
        by,
        matched: matching.filter(saysSomething).map(({ id }) => id),
      };
    },
  };
}
