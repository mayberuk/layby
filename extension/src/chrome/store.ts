import { type DBSchema, openDB } from "idb";
import * as v from "valibot";
import {
  type ClosedTab,
  type OpenTab,
  readSavedTab,
  type SavedTab,
  SavedTabSchema,
  type SnoozedTab,
  type Undo,
  UndoSchema,
} from "../tabs/saved-tab";
import { announce, type Changed } from "./changes";

export const KEPT_CLOSED = 10_000;

export type Store = {
  open(): Promise<OpenTab[]>;
  /** Newest first. */
  closed(): Promise<ClosedTab[]>;
  closedCount(): Promise<number>;
  /** Soonest first. */
  snoozed(): Promise<SnoozedTab[]>;
  get(keys: string[]): Promise<SavedTab[]>;
  /** Closed and snoozed tabs with one of these addresses, newest first. */
  away(urls: string[]): Promise<(ClosedTab | SnoozedTab)[]>;
  reopening(): Promise<(ClosedTab | SnoozedTab)[]>;
  undo(): Promise<Undo | null>;
  /** One transaction: everything in it is saved, or nothing is. */
  write(change: { put?: SavedTab[]; remove?: string[]; undo?: Undo | null }): Promise<void>;
};

type Database = DBSchema & {
  tabs: {
    key: string;
    value: SavedTab;
    indexes: { tabId: number; closedAt: number; until: number; url: string; reopening: number };
  };
  undo: { key: string; value: Undo };
};

const readAll = (rows: unknown[]) => rows.map(readSavedTab).filter((tab) => tab !== null);

const readClosedTabs = (rows: unknown[]) => readAll(rows).filter((tab) => tab.state === "closed");

const isAway = (tab: SavedTab): tab is ClosedTab | SnoozedTab => tab.state !== "open";

const leftAt = (tab: ClosedTab | SnoozedTab) =>
  tab.state === "closed" ? tab.closedAt : tab.snoozedAt;

const listOf = (tab: SavedTab): Changed => (tab.state === "open" ? "open" : "closed");

export async function openStore(): Promise<Store> {
  const db = await openDB<Database>("layby", 1, {
    upgrade(database) {
      const tabs = database.createObjectStore("tabs", { keyPath: "key" });
      for (const field of ["tabId", "closedAt", "until", "url", "reopening"] as const) {
        tabs.createIndex(field, field);
      }
      database.createObjectStore("undo");
    },
    blocking() {
      db.close();
    },
  });

  async function closed(): Promise<ClosedTab[]> {
    const rows = await db.getAllFromIndex("tabs", "closedAt");
    return readClosedTabs(rows).reverse();
  }

  return {
    async open() {
      const rows = await db.getAllFromIndex("tabs", "tabId");
      return readAll(rows).filter((tab) => tab.state === "open");
    },

    closed,

    async snoozed() {
      const rows = await db.getAllFromIndex("tabs", "until");
      return readAll(rows).filter((tab) => tab.state === "snoozed");
    },

    async closedCount() {
      // Not the index's count, which includes rows that can't be read.
      return (await closed()).length;
    },

    async get(keys) {
      return readAll(await Promise.all(keys.map((key) => db.get("tabs", key))));
    },

    async away(urls) {
      const rows = await Promise.all(
        [...new Set(urls)].map((url) => db.getAllFromIndex("tabs", "url", url)),
      );
      return readAll(rows.flat())
        .filter(isAway)
        .sort((a, b) => leftAt(b) - leftAt(a));
    },

    async reopening() {
      return readAll(await db.getAllFromIndex("tabs", "reopening")).filter(isAway);
    },

    async undo() {
      const result = v.safeParse(UndoSchema, await db.get("undo", "last"));
      return result.success ? result.output : null;
    },

    async write({ put = [], remove = [], undo }) {
      // Parsing drops fields left over from another state, which would keep it in that index.
      const records = put.map((tab) => v.parse(SavedTabSchema, tab));
      const transaction = db.transaction(["tabs", "undo"], "readwrite", { durability: "strict" });
      const tabs = transaction.objectStore("tabs");
      const changed = new Set<Changed>();

      try {
        for (const key of remove) {
          const before = await tabs.get(key);
          if (!before) continue;
          changed.add(listOf(before));
          changed.add("closed");
          await tabs.delete(key);
        }
        for (const record of records) {
          const before = await tabs.get(record.key);
          if (before) changed.add(listOf(before));
          changed.add(listOf(record));
          await tabs.put(record);
        }
        if (records.some((record) => record.state === "closed")) {
          const byAge = tabs.index("closedAt");
          if ((await byAge.count()) > KEPT_CLOSED) {
            const closedTabs = readClosedTabs(await byAge.getAll());
            const extra = Math.max(0, closedTabs.length - KEPT_CLOSED);
            for (const { key } of closedTabs.slice(0, extra)) await tabs.delete(key);
          }
        }
        if (undo !== undefined) {
          const undos = transaction.objectStore("undo");
          if (undo) await undos.put(undo, "last");
          else await undos.delete("last");
          changed.add("closed");
        }
        await transaction.done;
      } catch (error) {
        // A value that can't be copied throws without ending the transaction, so end it here.
        try {
          transaction.abort();
        } catch {
          // The database has already ended it.
        }
        await transaction.done.catch(() => {});
        throw error;
      }

      for (const list of changed) announce(list);
    },
  };
}
