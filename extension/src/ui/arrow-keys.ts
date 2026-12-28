export function moveFocus(from: HTMLElement, by: 1 | -1): void {
  const popup = from.closest("[data-popup]");
  const stops = [...(popup?.querySelectorAll<HTMLElement>("input, [data-row]") ?? [])];
  const at = stops.indexOf(from);
  if (at >= 0) stops[at + by]?.focus();
}
