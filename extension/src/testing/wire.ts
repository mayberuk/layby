export type Call =
  | "save"
  | "database.open"
  | "storage.set"
  | "alarms.create"
  | "permissions.contains"
  | "permissions.request"
  | "scripting.executeScript"
  | "webNavigation.getAllFrames"
  | "tabs.sendMessage"
  | "tabs.get"
  | "tabs.query"
  | "tabs.create"
  | "tabs.remove"
  | "tabs.update"
  | "tabs.move"
  | "tabs.group"
  | "tabs.ungroup"
  | "tabs.discard"
  | "tabGroups.move"
  | "tabGroups.update"
  | "action.setBadgeBackgroundColor"
  | "action.openPopup"
  | "windows.create"
  | "helper.connect";

/** One life of the background code. Nothing asked for in a life that has ended is ever answered. */
export type Run = { alive: boolean };

export type Wire = ReturnType<typeof createWire>;

// The same order as fake-indexeddb, so the database and Chrome take turns.
function nextTask(job: () => void): void {
  const { setImmediate, scheduler } = globalThis as {
    setImmediate?: (job: () => void) => unknown;
    scheduler?: { postTask: (job: () => void) => Promise<void> };
  };
  if (setImmediate) setImmediate(job);
  else if (scheduler) void scheduler.postTask(job);
  else setTimeout(job, 0);
}

const turn = () => new Promise<void>((resolve) => nextTask(resolve));

let channels = 0;

// Pages hear about saves on a BroadcastChannel, which a browser delivers after the tasks above.
function earlierBroadcastsHeard(): Promise<void> {
  const name = `pretend-chrome-${++channels}`;
  const from = new BroadcastChannel(name);
  const to = new BroadcastChannel(name);
  return new Promise((resolve) => {
    to.addEventListener("message", () => {
      from.close();
      to.close();
      resolve();
    });
    from.postMessage(null);
  });
}

/** What passes between the code under test and the pretend Chrome, in the order it was sent. */
export function createWire() {
  let run: Run = { alive: true };
  let stopped = false;
  let activity = 0;
  let draining = false;
  const jobs: (() => void)[] = [];
  const underway = new Set<object>();
  const stops = { before: new Set<string>(), after: new Set<string>() };
  const failures = new Map<string, (string | undefined)[]>();
  const stopListeners: (() => void)[] = [];

  function drain(): void {
    const job = jobs.shift();
    try {
      job?.();
    } finally {
      draining = jobs.length > 0;
      if (draining) nextTask(drain);
    }
  }

  function post(job: () => void): void {
    activity++;
    jobs.push(job);
    if (draining) return;
    draining = true;
    nextTask(drain);
  }

  function stop(): void {
    if (stopped) return;
    stopped = true;
    run.alive = false;
    for (const listener of stopListeners) listener();
  }

  /** What a test has asked to happen to this call. Each request is used once. */
  function planFor(call: string): { before: boolean; after: boolean; failure?: string } {
    const before = !stopped && stops.before.delete(call);
    const after = !stopped && !before && stops.after.delete(call);
    return { before, after, failure: before ? undefined : failures.get(call)?.shift() };
  }

  /** Does the work now, and answers after any events the work caused. */
  function request<T>(name: string, work: () => T | Promise<T>): Promise<T> {
    const caller = run;
    if (!caller.alive) return new Promise(() => {});
    const plan = planFor(name);
    if (plan.before) {
      stop();
      return new Promise(() => {});
    }
    return new Promise((resolve, reject) => {
      const answer = (deliver: () => void) => post(() => caller.alive && deliver());
      const refuse = (error: Error) => answer(() => reject(error));
      try {
        if (plan.failure !== undefined) throw new Error(plan.failure);
        const result = work();
        if (result instanceof Promise) result.then((value) => answer(() => resolve(value)), refuse);
        else answer(() => resolve(result));
      } catch (error) {
        refuse(error as Error);
      }
      if (plan.after) stop();
    });
  }

  async function quiet(): Promise<void> {
    for (;;) {
      while (jobs.length > 0 || underway.size > 0) await turn();
      const before = activity;
      await earlierBroadcastsHeard();
      await turn();
      if (activity === before && jobs.length === 0 && underway.size === 0) return;
    }
  }

  return {
    post,
    stop,
    request,
    planFor,
    run: () => run,
    isStopped: () => stopped,
    onStop: (listener: () => void) => void stopListeners.push(listener),
    stopAt: (call: Call, when: "before" | "after") => void stops[when].add(call),
    fail: (call: Call, message: string, after: number) =>
      void failures.set(call, [
        ...(failures.get(call) ?? []),
        ...Array<undefined>(after).fill(undefined),
        message,
      ]),
    /** Database work in progress, which `settle` waits for. */
    began(work: object): void {
      activity++;
      underway.add(work);
    },
    ended: (work: object) => void underway.delete(work),
    async settle(): Promise<void> {
      await quiet();
      // Nothing of the stopped code can wake now, so later calls come from a page or the test.
      if (!run.alive) run = { alive: true };
    },
    /** A new life for the background code. */
    begin(): void {
      run = { alive: true };
      stopped = false;
    },
  };
}
