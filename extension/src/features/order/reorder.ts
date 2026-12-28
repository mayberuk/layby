/** The same array when nothing moves. */
export function reorder(order: string[], id: string, to: number): string[] {
  const from = order.indexOf(id);
  if (from < 0 || to < 0 || to >= order.length || to === from) return order;
  const next = order.filter((other) => other !== id);
  next.splice(to, 0, id);
  return next;
}
