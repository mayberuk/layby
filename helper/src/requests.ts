import type { Reason, Result } from "@layby/shared/protocol";

export const OPEN_WITHIN = 10_000;
export const CLOSED_WITHIN = 60_000;
// Long enough that a slow-starting profile is still told not to move the link.
export const EXPECTED_FOR = 5 * 60_000;

type Kind = "open" | "closed";
type Target = { requestId: string; to: string };
type Request = Target | (Target & { url: string; reason: Reason });

export type Requests = {
  add(request: Request, kind: Kind): void;
  settle(requestId: string, result: Result, from?: string): void;
  left(profileId: string): void;
  expectedBy(profileId: string): { requestId: string; url: string; reason: Reason }[];
  stop(): void;
};

type Held = Request & {
  kind: Kind;
  answered: boolean;
  deadline: ReturnType<typeof setTimeout>;
  expiry?: ReturnType<typeof setTimeout>;
};

export function createRequests(answer: (requestId: string, result: Result) => void): Requests {
  const held = new Map<string, Held>();

  function forget(requestId: string): void {
    const request = held.get(requestId);
    if (!request) return;
    clearTimeout(request.deadline);
    clearTimeout(request.expiry);
    held.delete(requestId);
  }

  function settle(requestId: string, result: Result, from?: string): void {
    const request = held.get(requestId);
    if (!request || (from !== undefined && request.to !== from)) return;
    const first = !request.answered;
    request.answered = true;
    clearTimeout(request.deadline);
    // A closed profile can still connect after no-answer, and must be told what to expect.
    if (request.kind === "open" || result !== "no-answer") forget(requestId);
    if (first) answer(requestId, result);
  }

  return {
    add(request, kind) {
      const { requestId } = request;
      if (held.has(requestId)) return;
      held.set(requestId, {
        ...request,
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
      for (const { requestId, to, kind } of held.values()) {
        if (to === profileId && kind === "open") settle(requestId, "no-answer");
      }
    },
    expectedBy(profileId) {
      return [...held.values()].flatMap((request) =>
        request.to === profileId && request.kind === "closed" && "url" in request
          ? [{ requestId: request.requestId, url: request.url, reason: request.reason }]
          : [],
      );
    },
    stop() {
      for (const requestId of held.keys()) forget(requestId);
    },
  };
}
