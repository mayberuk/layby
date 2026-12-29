import { refuse } from "./covered";
import { createEvent } from "./events";
import type { Wire } from "./wire";

const pages = { origins: ["http://*/*", "https://*/*"] };

export function createPermissions(wire: Wire) {
  let granted = false;
  let refused = false;
  const onAdded = createEvent<[typeof pages]>(wire);
  const onRemoved = createEvent<[typeof pages]>(wire);

  function set(on: boolean): void {
    if (on === granted) return;
    granted = on;
    (on ? onAdded : onRemoved).emit(structuredClone(pages));
  }

  function check(wanted: unknown) {
    if (JSON.stringify(wanted) !== JSON.stringify(pages)) refuse("other permissions");
  }

  return {
    has: () => granted,
    set,
    refuse: (on: boolean) => void (refused = on),
    api: {
      contains(wanted: unknown) {
        check(wanted);
        return wire.request("permissions.contains", () => granted);
      },
      request(wanted: unknown) {
        check(wanted);
        return wire.request("permissions.request", () => {
          if (!refused) set(true);
          return granted;
        });
      },
      onAdded: onAdded.api,
      onRemoved: onRemoved.api,
    },
  };
}
