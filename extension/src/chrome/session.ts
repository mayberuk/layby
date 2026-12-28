/** False after Chrome starts or Layby reloads. */
export async function sessionKnown(): Promise<boolean> {
  const { session } = await chrome.storage.session.get("session");
  return session !== undefined;
}

/** Call only after the first comparison is saved. */
export async function rememberSession(): Promise<void> {
  await chrome.storage.session.set({ session: true });
}
