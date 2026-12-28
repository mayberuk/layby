/** The nearest block to the left that the order knows, or null when there is none. */
export function knownLeftOf(order: string[], dragged: string, bar: string[]): string | null {
  return bar.slice(0, bar.indexOf(dragged)).findLast((id) => order.includes(id)) ?? null;
}

/** The order once it has followed a drag. `bar` has the ids of a window's blocks, left to right. */
export function orderAfterDrag(order: string[], dragged: string, bar: string[]): string[] {
  if (!order.includes(dragged) || !bar.includes(dragged)) return order;
  const rest = order.filter((id) => id !== dragged);
  const left = knownLeftOf(rest, dragged, bar);
  return rest.toSpliced(left === null ? 0 : rest.indexOf(left) + 1, 0, dragged);
}
