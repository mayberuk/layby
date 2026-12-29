import {
  COLORS,
  newShared,
  readRules,
  type Rule,
  type RuleGroup,
  type Shared,
  type Then,
} from "@layby/shared";

const HOUR = 3_600_000;
const MOST = 4;

export type OpenPage = { url: string; title: string; windowId: number; index: number };

/** A rule to tick, the group it would make, and how many open tabs it speaks for. */
export type Offer = { rule: Rule; group?: RuleGroup; open: number };

type Found = {
  look: "site" | "address";
  value: string;
  then: Then;
  isGrouped: boolean;
  pages: OpenPage[];
};

/** The pattern for a search engine's results, or null for any other page. */
function resultsOf({ hostname, pathname, searchParams }: URL): string | null {
  const isResults =
    pathname === "/search" &&
    /^(www\.)?(google\.[a-z]{2,3}(\.[a-z]{2})?|bing\.com)$/.test(hostname);
  if (isResults) return `${hostname}/search?*`;
  const isDuck = /^(www\.)?duckduckgo\.com$/.test(hostname) && searchParams.has("q");
  return isDuck ? `${hostname}/?*q=*` : null;
}

const firstLabel = (host: string) => host.split(".").find((label) => label !== "www") ?? host;

function kindOf(url: URL): Omit<Found, "pages"> {
  const host = url.hostname;
  const results = resultsOf(url);
  const found = { look: "site" as const, value: host, isGrouped: false };
  if (results) return { ...found, look: "address", value: results, then: { close: 2 * HOUR } };
  if (host === "localhost" || host === "127.0.0.1") return { ...found, then: { close: 12 * HOUR } };
  const label = firstLabel(host);
  if (label === "search") return { ...found, then: { close: 2 * HOUR } };
  if (label === "calendar") return { ...found, then: { pin: true } };
  return { ...found, isGrouped: true, then: { close: 72 * HOUR } };
}

function find(pages: OpenPage[]): Found[] {
  const found = new Map<string, Found>();
  const inOrder = pages.toSorted((a, b) => a.windowId - b.windowId || a.index - b.index);
  for (const page of inOrder) {
    if (!/^https?:/.test(page.url) || !URL.canParse(page.url)) continue;
    const kind = kindOf(new URL(page.url));
    const key = `${kind.look} ${kind.value}`;
    const one = found.get(key) ?? { ...kind, pages: [] };
    one.pages.push(page);
    found.set(key, one);
  }
  return [...found.values()];
}

/** A site's short name, or the whole site when another has the same or Layby keeps it. */
function namesOf(sites: string[]): Map<string, string> {
  const short = (site: string) => {
    const label = firstLabel(site);
    return label.charAt(0).toUpperCase() + label.slice(1);
  };
  return new Map(
    sites.map((site) => {
      const name = short(site);
      const isShared = sites.filter((other) => short(other) === name).length > 1;
      return [site, isShared || name === "Dormant" ? site : name];
    }),
  );
}

/** Up to four rules made from the open tabs, leaving out what a tab rule already covers. */
export function suggestRules(pages: OpenPage[], shared: Shared = newShared()): Offer[] {
  const rules = readRules(shared);
  const chosen = find(pages)
    // One tab isn't worth a group.
    .filter((one) => !one.isGrouped || one.pages.length > 1)
    .filter((one) => one.pages.every((page) => rules.settle(page, ["tab"]).matched.length === 0))
    .sort((a, b) => b.pages.length - a.pages.length)
    .slice(0, MOST);

  const names = namesOf(chosen.filter((one) => one.isGrouped).map((one) => one.value));
  const taken = new Set(shared.groups.map((group) => group.color));
  return chosen.map(({ look, value, then, isGrouped, pages: open }) => {
    const rule: Rule = {
      id: crypto.randomUUID(),
      when: "tab",
      any: false,
      conditions: [{ look, value }],
      then,
    };
    if (!isGrouped) return { rule, open: open.length };

    const name = names.get(value)!;
    const known = shared.groups.find((group) => group.name.trim() === name);
    if (known) return { rule: { ...rule, then: { group: known.id, ...then } }, open: open.length };
    const color = COLORS.find((each) => !taken.has(each)) ?? COLORS[0];
    taken.add(color);
    const group = { id: crypto.randomUUID(), name, color };
    return { rule: { ...rule, then: { group: group.id, ...then } }, group, open: open.length };
  });
}
