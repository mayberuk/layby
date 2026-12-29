import { type Condition, readPattern, type Rule, shownAddress } from "@layby/shared";

/** Matches this address and no other. */
function exactly(url: string): Condition {
  const example = shownAddress(url);
  // In "address is like" a star means anything, and nothing can escape it.
  const pattern = `^${url.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}$`;
  // Past the longest pattern Layby reads, a star that means too much is better than no match.
  return url.includes("*") && readPattern(pattern).ok
    ? { look: "address-regex", value: pattern, example }
    : { look: "address", value: example, example };
}

/** Opens links to this address in the profile from now on. */
export function alwaysRule(id: string, url: string, profile: string): Rule {
  return { id, when: "link", any: false, conditions: [exactly(url)], then: { profile } };
}
