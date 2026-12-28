import type { Wire } from "./wire";

type Listener<Args extends unknown[]> = (...args: Args) => unknown;

export type PretendEvent<Args extends unknown[]> = ReturnType<typeof createEvent<Args>>;

export function createEvent<Args extends unknown[]>(wire: Wire) {
  const listeners = new Set<Listener<Args>>();
  wire.onStop(() => listeners.clear());

  return {
    listeners,
    emit(...args: Args): void {
      wire.post(() => {
        for (const listener of [...listeners]) {
          if (!listeners.has(listener)) continue;
          try {
            listener(...args);
          } catch (error) {
            // Chrome carries on to the next listener. Left unhandled so that the test fails.
            void Promise.reject(error as Error);
          }
        }
      });
    },
    api: {
      addListener: (listener: Listener<Args>) => {
        if (wire.run().alive) listeners.add(listener);
      },
      removeListener: (listener: Listener<Args>) => void listeners.delete(listener),
      hasListener: (listener: Listener<Args>) => listeners.has(listener),
      hasListeners: () => listeners.size > 0,
    },
  };
}
