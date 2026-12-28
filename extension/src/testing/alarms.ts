import { onlyOptions } from "./covered";
import { createEvent } from "./events";
import type { Wire } from "./wire";

type Alarm = { name: string; scheduledTime: number };
type AlarmInfo = { when?: number; delayInMinutes?: number };

export function createAlarms(wire: Wire, now: () => number) {
  const alarms = new Map<string, Alarm>();
  const onAlarm = createEvent<[Alarm]>(wire);

  function create(name: string, info: AlarmInfo): void {
    if (info.when !== undefined && info.delayInMinutes !== undefined) {
      throw new Error("Cannot set both when and delayInMinutes.");
    }
    const scheduledTime = info.when ?? now() + (info.delayInMinutes ?? Number.NaN) * 60_000;
    if (Number.isNaN(scheduledTime)) {
      throw new Error("Must set at least one of when, delayInMinutes, or periodInMinutes.");
    }
    alarms.delete(name);
    alarms.set(name, { name, scheduledTime });
  }

  return {
    /** The earliest alarm due by `time`. Of two at the same time, the one set first. */
    due(time: number): Alarm | undefined {
      return [...alarms.values()]
        .filter((alarm) => alarm.scheduledTime <= time)
        .sort((a, b) => a.scheduledTime - b.scheduledTime)[0];
    },
    fire(alarm: Alarm): void {
      alarms.delete(alarm.name);
      onAlarm.emit(alarm);
    },
    api: {
      create(...args: [AlarmInfo] | [string, AlarmInfo]): Promise<void> {
        const [name, info] = args.length === 1 ? ["", args[0]] : args;
        onlyOptions("chrome.alarms.create", info, ["when", "delayInMinutes"]);
        return wire.request("alarms.create", () => create(name, info));
      },
      clear: (name = "") => wire.request("alarms.clear", () => alarms.delete(name)),
      getAll: () =>
        wire.request("alarms.getAll", () => [...alarms.values()].map((alarm) => ({ ...alarm }))),
      onAlarm: onAlarm.api,
    },
  };
}
