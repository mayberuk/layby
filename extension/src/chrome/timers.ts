/** Replaces a timer with the same name. */
export async function setTimer(name: string, at: number): Promise<void> {
  await chrome.alarms.create(name, { when: at });
}

export async function clearTimer(name: string): Promise<void> {
  await chrome.alarms.clear(name);
}

export function onTimer(listener: (name: string) => void): void {
  chrome.alarms.onAlarm.addListener((alarm) => listener(alarm.name));
}
