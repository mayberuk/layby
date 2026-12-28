import { type FromHelper, HELPER_NAME, type ToHelper } from "@layby/shared/protocol";
import { createEvent } from "./events";
import type { Wire } from "./wire";

/** Whether the helper program can be started. */
export type HelperInstall = "here" | "not-installed" | "not-allowed";

const REFUSALS = {
  "not-installed": "Specified native messaging host not found.",
  "not-allowed": "Access to the specified native messaging host is forbidden.",
};
const EXITED = "Native host has exited.";

type Port = { deliver(message: unknown): void; drop(why: string): void; shut(): void };

export function createHelper(wire: Wire, duringError: (message: string, work: () => void) => void) {
  let installed: HelperInstall = "not-installed";
  const received: ToHelper[] = [];
  const ports = new Set<Port>();

  wire.onStop(() => {
    for (const port of ports) port.shut();
  });

  function connectNative(name: string) {
    const plan = wire.planFor("helper.connect");
    if (plan.before) wire.stop();
    if (plan.failure !== undefined) throw new Error(plan.failure);

    const install = name === HELPER_NAME ? installed : "not-installed";
    const onMessage = createEvent<[unknown]>(wire);
    const onDisconnect = createEvent<[unknown]>(wire);
    let isOpen = wire.run().alive;
    const api = {
      name: "",
      onMessage: onMessage.api,
      onDisconnect: onDisconnect.api,
      postMessage(message: unknown) {
        if (!isOpen) throw new Error("Attempting to use a disconnected port object");
        if (install === "here") received.push(JSON.parse(JSON.stringify(message)) as ToHelper);
      },
      disconnect: () => port.shut(),
    };
    const port: Port = {
      deliver(message) {
        wire.post(() => {
          if (isOpen) for (const listener of [...onMessage.listeners]) listener(message);
        });
      },
      drop(why) {
        wire.post(() => {
          if (!isOpen) return;
          port.shut();
          duringError(why, () => {
            for (const listener of [...onDisconnect.listeners]) listener(api);
          });
        });
      },
      shut() {
        isOpen = false;
        ports.delete(port);
      },
    };
    if (isOpen) ports.add(port);
    if (install !== "here") port.drop(REFUSALS[install]);
    if (plan.after) wire.stop();
    return api;
  }

  return {
    connectNative,
    is: (state: HelperInstall) => void (installed = state),
    received: () => structuredClone(received),
    say(message: FromHelper): void {
      for (const port of ports) port.deliver(structuredClone(message));
    },
    end(): void {
      for (const port of ports) port.drop(EXITED);
    },
  };
}
