import * as fake from "fake-indexeddb";
import type { Run, Wire } from "./wire";

const FULL_DISK = "QuotaExceededError";

// fake-indexeddb has no public way to undo a transaction as it completes, or to end one unheard.
type Internals = {
  listeners: { callback: unknown }[];
  _state: string;
  _rollbackLog: unknown[];
  _abort(name: string | null): void;
  _markFinished(): void;
  _execRequestAsync(what: { request?: IDBRequest }): IDBRequest;
};
type Shared = { transactions: IDBTransaction[]; processTransactions: () => void };

const inside = (transaction: IDBTransaction) => transaction as unknown as Internals;
const shared = (db: IDBDatabase) => (db as unknown as { _rawDatabase: Shared })._rawDatabase;

const {
  IDBCursor,
  IDBCursorWithValue,
  IDBDatabase,
  IDBFactory,
  IDBIndex,
  IDBKeyRange,
  IDBObjectStore,
  IDBOpenDBRequest,
  IDBRequest,
  IDBTransaction,
  IDBVersionChangeEvent,
} = fake;

/** IndexedDB kept in memory, that can fail to save and can lose the code that was using it. */
export function createDatabase(wire: Wire): Record<string, unknown> {
  const factory = new IDBFactory();
  const begin = factory.open.bind(factory);
  const connections = new Set<IDBDatabase>();
  const live = new Map<IDBTransaction, () => void>();

  /** Undoes a transaction. Its code hears nothing, and anything more it asks for never answers. */
  function abandon(transaction: IDBTransaction, silence: () => void): void {
    const raw = shared(transaction.db);
    live.delete(transaction);
    wire.ended(transaction);
    silence();
    if (inside(transaction)._state !== "finished") inside(transaction)._abort(null);
    raw.transactions = raw.transactions.filter((other) => other !== transaction);
    raw.processTransactions();
    hang(transaction);
  }

  /** An active transaction whose requests stay pending, where a finished one would throw. */
  function hang(transaction: IDBTransaction): void {
    inside(transaction)._state = "active";
    inside(transaction)._execRequestAsync = () => new IDBRequest();
    inside(transaction)._markFinished = () => {};
    const dispatch = transaction.dispatchEvent.bind(transaction);
    transaction.dispatchEvent = (event) => event.type === "complete" || dispatch(event);
    transaction.addEventListener = () => {};
    transaction.abort = () => {};
    transaction.commit = () => {};
  }

  function watch(transaction: IDBTransaction, run: Run): void {
    const internals = inside(transaction);
    const own = new Set(internals.listeners);
    const dispatch = transaction.dispatchEvent.bind(transaction);
    const execute = internals._execRequestAsync.bind(transaction);
    const heard = new WeakSet<IDBRequest>();

    internals._execRequestAsync = (what) => {
      const request = execute(what);
      if (heard.has(request)) return request;
      heard.add(request);
      const deliver = request.dispatchEvent.bind(request);
      request.dispatchEvent = (event) => !run.alive || deliver(event);
      return request;
    };

    function silence(): void {
      const { processTransactions } = shared(transaction.db);
      internals.listeners = internals.listeners.filter(
        (listener) => own.has(listener) || listener.callback === processTransactions,
      );
      transaction.onabort = transaction.oncomplete = transaction.onerror = null;
    }

    transaction.dispatchEvent = (event) => {
      const saving =
        event.type === "complete" &&
        transaction.mode === "readwrite" &&
        internals._rollbackLog.length > 0 &&
        live.has(transaction);
      if (!saving) {
        if (event.type !== "error") {
          live.delete(transaction);
          wire.ended(transaction);
        }
        return dispatch(event);
      }

      const plan = wire.planFor("save");
      if (plan.before) {
        internals._abort(null);
        wire.stop();
        return true;
      }
      if (plan.failure !== undefined) {
        // Chrome finds the disk full only at the end, after each request has succeeded.
        internals._abort(FULL_DISK);
        Object.defineProperty(transaction, "error", {
          value: new DOMException(plan.failure, FULL_DISK),
        });
        return true;
      }
      live.delete(transaction);
      wire.ended(transaction);
      if (plan.after) {
        silence();
        wire.stop();
      }
      return dispatch(event);
    };

    live.set(transaction, silence);
    wire.began(transaction);
  }

  function connect(db: IDBDatabase, run: Run): void {
    if (connections.has(db)) return;
    connections.add(db);
    const start = db.transaction.bind(db);
    db.transaction = (stores, mode, options) => {
      if (run.alive) {
        const transaction = start(stores, mode, options);
        watch(transaction, run);
        return transaction;
      }
      if (wire.run().alive) {
        throw new Error("This database was opened before the background code stopped. Reopen it.");
      }
      const Transaction = IDBTransaction as unknown as new (
        ...args: [string[], string, string, IDBDatabase]
      ) => IDBTransaction;
      const transaction = new Transaction(
        [stores].flat() as string[],
        mode ?? "readonly",
        "default",
        db,
      );
      hang(transaction);
      return transaction;
    };
  }

  function open(name: string, version?: number): IDBOpenDBRequest {
    const run = wire.run();
    if (!run.alive) return new IDBOpenDBRequest();
    const plan = wire.planFor("database.open");
    if (plan.before) {
      wire.stop();
      return new IDBOpenDBRequest();
    }
    if (plan.failure !== undefined) return refuseToOpen(plan.failure, run);

    const request = begin(name, version);
    const deliver = request.dispatchEvent.bind(request);
    wire.began(request);
    request.dispatchEvent = (event) => {
      if (event.type === "upgradeneeded") {
        if (!run.alive) {
          request.transaction?.abort();
          return true;
        }
        wire.began(request);
        connect(request.result, run);
        if (request.transaction) watch(request.transaction, run);
        return deliver(event);
      }
      // A blocked open waits for another page to close the database, which may be never.
      wire.ended(request);
      if (event.type === "success") {
        if (run.alive && plan.after) wire.stop();
        if (!run.alive) request.result.close();
        else connect(request.result, run);
      }
      return !run.alive || deliver(event);
    };
    return request;
  }

  function refuseToOpen(message: string, run: Run): IDBOpenDBRequest {
    const request = new IDBOpenDBRequest();
    wire.post(() => {
      if (!run.alive) return;
      const refused = { readyState: "done", error: new DOMException(message, "UnknownError") };
      for (const [name, value] of Object.entries(refused)) {
        Object.defineProperty(request, name, { value });
      }
      request.dispatchEvent(new IDBVersionChangeEvent("error"));
    });
    return request;
  }

  wire.onStop(() => {
    for (const [transaction, silence] of live) abandon(transaction, silence);
    for (const db of connections) db.close();
    connections.clear();
  });

  factory.open = open;
  return {
    indexedDB: factory,
    IDBCursor,
    IDBCursorWithValue,
    IDBDatabase,
    IDBFactory,
    IDBIndex,
    IDBKeyRange,
    IDBObjectStore,
    IDBOpenDBRequest,
    IDBRequest,
    IDBTransaction,
    IDBVersionChangeEvent,
  };
}
