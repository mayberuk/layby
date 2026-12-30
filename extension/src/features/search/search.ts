import { shownAddress } from "@layby/shared";

type Searchable = { title: string; url: string; group: { title: string } | null };

// Not Infinity, which can't be subtracted from itself when two windows have a tab in front.
const used = (tab: { active: boolean; lastUsed: number }) =>
  tab.active ? Number.MAX_SAFE_INTEGER : tab.lastUsed;

export const byLastUsed = <T extends { active: boolean; lastUsed: number }>(a: T, b: T) =>
  used(b) - used(a);

export function wordsIn(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean);
}

export function find<T extends Searchable>(tabs: readonly T[], query: string): T[] {
  const words = wordsIn(query);
  if (words.length === 0) return [];
  return tabs.filter((tab) => {
    const texts = [tab.title, shownAddress(tab.url), tab.group?.title ?? ""].map((text) =>
      text.toLowerCase(),
    );
    return words.every((word) => texts.some((text) => text.includes(word)));
  });
}
