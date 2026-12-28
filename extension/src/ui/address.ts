export function shownAddress(url: string): string {
  const rest = /^https?:\/\/(.*)$/s.exec(url)?.[1];
  if (rest === undefined) return url;
  return /^[^/?#]+\/$/.test(rest) ? rest.slice(0, -1) : rest;
}
