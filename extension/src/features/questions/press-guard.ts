/** Long enough that a card which has just appeared, or been uncovered, isn't pressed by a click already on its way. */
export const CLEAR_FOR = 500;

/** Whether the pointer may press the card. Times are in milliseconds. */
export function pressGuard() {
  let isInSight = false;
  let since = 0;
  return {
    /** Chrome's answer to whether anything covers, fades, filters or distorts the card. */
    sees(isVisible: boolean, at: number): void {
      if (isVisible && !isInSight) since = at;
      isInSight = isVisible;
    },
    /** The page changed the element that holds the card, which it can to move it under a click. */
    touched(at: number): void {
      since = at;
    },
    allows: (at: number) => isInSight && at - since >= CLEAR_FOR,
  };
}
