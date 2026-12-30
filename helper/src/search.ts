import { randomUUID } from "node:crypto";
import type { FoundTab, FromHelper, Profile } from "@layby/shared/protocol";
import type { Peers } from "./peers";

const SEARCH_WITHIN = 750;

type Result = Profile & { tabs: FoundTab[] };
type Outgoing = {
  waiting: Map<string, Profile>;
  matches: Result[];
  timer: ReturnType<typeof setTimeout>;
};
type Incoming = {
  from: string;
  requestId: string;
  timer: ReturnType<typeof setTimeout>;
};

export function relaySearch(peers: () => Peers, notify: (message: FromHelper) => void) {
  const outgoing = new Map<string, Outgoing>();
  const incoming = new Map<string, Incoming>();

  function finish(requestId: string) {
    const search = outgoing.get(requestId);
    if (!search) return;
    clearTimeout(search.timer);
    outgoing.delete(requestId);
    search.matches.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    notify({ type: "results", requestId, profiles: search.matches });
  }

  return {
    search(requestId: string, query: string) {
      if (outgoing.has(requestId)) return;
      const waiting = new Map(
        peers()
          .here()
          .flatMap((profile) =>
            peers().send(profile.id, { type: "find", requestId, query })
              ? [[profile.id, profile]]
              : [],
          ),
      );
      outgoing.set(requestId, {
        waiting,
        matches: [],
        timer: setTimeout(() => finish(requestId), SEARCH_WITHIN),
      });
      if (!waiting.size) finish(requestId);
    },
    find(from: string, requestId: string, query: string) {
      const id = randomUUID();
      incoming.set(id, {
        from,
        requestId,
        timer: setTimeout(() => incoming.delete(id), SEARCH_WITHIN),
      });
      notify({ type: "find", requestId: id, from, query });
    },
    found(requestId: string, tabs: FoundTab[]) {
      const search = incoming.get(requestId);
      if (!search) return;
      clearTimeout(search.timer);
      incoming.delete(requestId);
      peers().send(search.from, { type: "found", requestId: search.requestId, tabs });
    },
    received(from: string, requestId: string, tabs: FoundTab[]) {
      const search = outgoing.get(requestId);
      const profile = search?.waiting.get(from);
      if (!search || !profile) return;
      search.waiting.delete(from);
      if (tabs.length) search.matches.push({ ...profile, tabs });
      if (!search.waiting.size) finish(requestId);
    },
    left(id: string) {
      for (const [requestId, search] of outgoing) {
        if (search.waiting.delete(id) && !search.waiting.size) finish(requestId);
      }
      for (const [requestId, search] of incoming) {
        if (search.from !== id) continue;
        clearTimeout(search.timer);
        incoming.delete(requestId);
      }
    },
    stop() {
      for (const search of outgoing.values()) clearTimeout(search.timer);
      for (const search of incoming.values()) clearTimeout(search.timer);
      outgoing.clear();
      incoming.clear();
    },
  };
}
