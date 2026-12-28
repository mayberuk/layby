import { readRules, type Page, type Shared } from "@layby/shared";
import type { ClosedTab, OpenTab } from "../../tabs/saved-tab";
import type { Draft } from "./draft";

const MOST = 50;

/** `closed` is newest first, and null while it isn't known. */
export function matchesOf(
  draft: Draft,
  shared: Shared,
  tabs: OpenTab[],
  closed: ClosedTab[] | null,
) {
  const { rule } = draft;
  // The rule's group as it will be named, which matters when that name is another group's.
  const group = draft.group ?? draft.renamed?.find(({ id }) => id === rule.then.group);
  const at = shared.rules.findIndex(({ id }) => id === rule.id);
  // A new rule goes to the top, so nothing is higher than it.
  const above = readRules({ ...shared, rules: shared.rules.slice(0, Math.max(at, 0)) });
  const own = readRules({ ...shared, rules: [rule] });

  function groupedHigher(page: Page): boolean {
    if (rule.then.group === undefined) return false;
    const other = above.settle(page, [rule.when]).group;
    return (
      other !== null && other.id !== rule.then.group && other.name.trim() !== group?.name.trim()
    );
  }

  const found: {
    key: string;
    url: string;
    title: string;
    state: "Open" | "Closed" | "Grouped by a higher rule";
  }[] = [];
  function collect(list: (OpenTab | ClosedTab)[]) {
    for (const tab of list) {
      if (found.length === MOST) return;
      if (!own.matches(rule.id, tab)) continue;
      const { key, url, title } = tab;
      const state = groupedHigher(tab)
        ? "Grouped by a higher rule"
        : tab.state === "open"
          ? "Open"
          : "Closed";
      found.push({ key, url, title, state });
    }
  }
  collect(tabs);
  collect(closed ?? []);
  return found;
}
