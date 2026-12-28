import { shownAddress } from "../../ui/address";

type Searchable = { title: string; url: string; group: { title: string } | null };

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
