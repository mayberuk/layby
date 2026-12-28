import * as v from "valibot";

/** False after Chrome starts or Layby reloads. */
export async function sessionKnown(): Promise<boolean> {
  const { session } = await chrome.storage.session.get("session");
  return session !== undefined;
}

/** Call only after the first comparison is saved. */
export async function rememberSession(): Promise<void> {
  await chrome.storage.session.set({ session: true });
}

const DRAG = "drag";

/** Chrome's ids of groups the person dragged, which the saved order hasn't followed yet. */
export async function unfinishedDrag(): Promise<number[]> {
  const { [DRAG]: kept } = await chrome.storage.session.get(DRAG);
  const read = v.safeParse(v.array(v.number()), kept);
  return read.success ? read.output : [];
}

export async function rememberDrag(groupIds: number[]): Promise<void> {
  const earlier = await unfinishedDrag();
  await chrome.storage.session.set({ [DRAG]: [...new Set([...earlier, ...groupIds])] });
}

export async function forgetDrag(): Promise<void> {
  await chrome.storage.session.remove(DRAG);
}
