export type Changed = "open" | "closed" | "settings" | "profiles";

const CHANNEL = "layby";

export function announce(changed: Changed): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage(changed);
  channel.close();
}

export function onChanged(listener: (changed: Changed) => void): () => void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.onmessage = (event: MessageEvent<Changed>) => listener(event.data);
  return () => channel.close();
}
