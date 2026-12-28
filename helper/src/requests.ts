import type { Result } from "@layby/shared/protocol";

export const OPEN_WITHIN = 10_000;
export const CLOSED_WITHIN = 60_000;
export const EXPECTED_FOR = 5 * 60_000;

export type Requests = {
  add(request: { requestId: string; to: string; url: string }, kind: "open" | "closed"): void;
  settle(requestId: string, result: Result): void;
  left(profileId: string): void;
  expectedBy(profileId: string): { requestId: string; url: string }[];
  stop(): void;
};

type Request = {
  to: string;
  url: string;
  kind: "open" | "closed";
  answered: boolean;
  deadline: ReturnType<typeof setTimeout>;
  expiry: ReturnType<typeof setTimeout> | undefined;
};

export function createRequests(answer: (requestId: string, result: Result) => void): Requests {
  const requests = new Map<string, Request>();

  function forget(requestId: string): void {
    const request = requests.get(requestId);
    if (!request) return;
    clearTimeout(request.deadline);
    clearTimeout(request.expiry);
    requests.delete(requestId);
  }

  function settle(requestId: string, result: Result): void {
    const request = requests.get(requestId);
    if (!request) return;
    const first = !request.answered;
    request.answered = true;
    clearTimeout(request.deadline);
    // A closed profile may still be starting after no-answer, and must be told what to expect.
    if (request.kind === "open" || result !== "no-answer") forget(requestId);
    if (first) answer(requestId, result);
  }

  return {
    add({ requestId, to, url }, kind) {
      if (requests.has(requestId)) return;
      requests.set(requestId, {
        to,
        url,
        kind,
        answered: false,
        deadline: setTimeout(
          () => settle(requestId, "no-answer"),
          kind === "open" ? OPEN_WITHIN : CLOSED_WITHIN,
        ),
        expiry: kind === "closed" ? setTimeout(() => forget(requestId), EXPECTED_FOR) : undefined,
      });
    },

    settle,

    left(profileId) {
      for (const [requestId, request] of requests) {
        if (request.kind === "open" && request.to === profileId) settle(requestId, "no-answer");
      }
    },

    expectedBy(profileId) {
      return [...requests]
        .filter(([, request]) => request.kind === "closed" && request.to === profileId)
        .map(([requestId, { url }]) => ({ requestId, url }));
    },

    stop() {
      for (const requestId of requests.keys()) forget(requestId);
    },
  };
}
