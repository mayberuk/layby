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

export function marks(text: string, words: string[]): { text: string; hit: boolean }[] {
  const hit = Array.from({ length: text.length }, () => false);
  for (const word of words) {
    // Slices are lowercased one at a time: lowercasing the whole text can change its length.
    for (let at = 0; at + word.length <= text.length; at++) {
      if (text.slice(at, at + word.length).toLowerCase() === word) {
        hit.fill(true, at, at + word.length);
      }
    }
  }
  const runs: { text: string; hit: boolean }[] = [];
  let start = 0;
  for (let end = 1; end <= text.length; end++) {
    if (end < text.length && hit[end] === hit[start]) continue;
    runs.push({ text: text.slice(start, end), hit: hit[start] === true });
    start = end;
  }
  return runs;
}
