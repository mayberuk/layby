type Timeout = { at: number; run: () => void };

/** A second or longer is time the code waits out, so it follows the pretend clock. */
const LONG = 1000;

export function createTimeouts(now: () => number) {
  // Bound, because a browser refuses these called on any other object.
  const real = {
    set: globalThis.setTimeout.bind(globalThis),
    clear: globalThis.clearTimeout.bind(globalThis),
  };
  const waiting = new Map<number, Timeout>();
  // Below zero, so an id is never mistaken for one of the real ones.
  let lastId = 0;

  return {
    globals: {
      setTimeout(job: (...args: unknown[]) => void, ms = 0, ...args: unknown[]) {
        if (ms < LONG) return real.set(job, ms, ...args);
        waiting.set(--lastId, { at: now() + ms, run: () => job(...args) });
        return lastId;
      },
      clearTimeout(id: Parameters<typeof clearTimeout>[0]) {
        if (!waiting.delete(id as unknown as number)) real.clear(id);
      },
    },
    /** The earliest one due by `time`. */
    due(time: number): (Timeout & { id: number }) | undefined {
      return [...waiting]
        .map(([id, timeout]) => ({ id, ...timeout }))
        .filter((timeout) => timeout.at <= time)
        .sort((a, b) => a.at - b.at)[0];
    },
    remove: (id: number) => void waiting.delete(id),
    empty: () => waiting.clear(),
  };
}
