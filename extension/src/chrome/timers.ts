import { now } from "./clock";

/** Replaces a timer with the same name. */
export async function setTimer(name: string, at: number): Promise<void> {
  await chrome.alarms.create(name, { when: at });
}

export async function clearTimer(name: string): Promise<void> {
  await chrome.alarms.clear(name);
}

type Heard = (alarm: { name: string }) => void;
const listening = new Set<Heard>();

export function onTimer(listener: (name: string) => void): void {
  const heard: Heard = (alarm) => listener(alarm.name);
  listening.add(heard);
  chrome.alarms.onAlarm.addListener(heard);
}

/** Runs the timer in a second, and again in 30 in case Chrome stops the background code first. */
export function soon(name: string): void {
  void setTimer(name, now() + 30_000);
  setTimeout(() => {
    for (const heard of listening) {
      if (chrome.alarms.onAlarm.hasListener(heard)) heard({ name });
    }
  }, 1_000);
}
