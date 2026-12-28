import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { createRequests } from "./requests";

const WORK = "3f1c2a9e-7b4d-4e21-9a6f-1c0d8e5b2a47";
const HOME = "8a2e6c14-0d93-4b7a-bf52-6e9a1d3c7f08";
const FIRST = "c4d7e812-5a36-4f9b-8c21-0b7e9d4a6153";
const SECOND = "19b5f3a7-e6c0-4d28-a174-92f8c0b3d5e6";
const THIRD = "5e08a9d2-3c71-4a6e-9f4b-d2a6178c0e93";

const DOCS = "https://acme.example/docs";
const MAIL = "https://acme.example/mail";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setUp() {
  const answers: [string, string][] = [];
  const requests = createRequests((requestId, result) => answers.push([requestId, result]));
  return { answers, requests };
}

test.each([
  { kind: "open", limit: 10_000 },
  { kind: "closed", limit: 60_000 },
] as const)(
  "a request to a profile that is $kind gets no-answer after $limit ms",
  ({ kind, limit }) => {
    const { answers, requests } = setUp();
    requests.add({ requestId: FIRST, to: WORK, url: DOCS, reason: "card" }, kind);

    vi.advanceTimersByTime(limit - 1);
    expect(answers).toEqual([]);

    vi.advanceTimersByTime(1);
    expect(answers).toEqual([[FIRST, "no-answer"]]);
  },
);

test.each(["open", "closed"] as const)(
  "only the first result for a request that is %s is passed on",
  (kind) => {
    const { answers, requests } = setUp();
    requests.add({ requestId: FIRST, to: WORK, url: DOCS, reason: "card" }, kind);

    requests.settle(FIRST, "done");
    requests.settle(FIRST, "refused");
    vi.advanceTimersByTime(10 * 60_000);

    expect(answers).toEqual([[FIRST, "done"]]);
  },
);

test("a result for a request nobody made is ignored", () => {
  const { answers, requests } = setUp();

  requests.settle(FIRST, "done");

  expect(answers).toEqual([]);
});

test("a profile leaving ends its open requests and keeps the ones starting it", () => {
  const { answers, requests } = setUp();
  requests.add({ requestId: FIRST, to: WORK, url: DOCS, reason: "card" }, "open");
  requests.add({ requestId: SECOND, to: WORK, url: MAIL, reason: "move" }, "closed");
  requests.add({ requestId: THIRD, to: HOME, url: DOCS, reason: "card" }, "open");

  requests.left(WORK);

  expect(answers).toEqual([[FIRST, "no-answer"]]);
  expect(requests.expectedBy(WORK)).toEqual([{ requestId: SECOND, url: MAIL, reason: "move" }]);

  requests.settle(SECOND, "done");
  requests.settle(THIRD, "done");
  expect(answers).toEqual([
    [FIRST, "no-answer"],
    [SECOND, "done"],
    [THIRD, "done"],
  ]);
});

test("each closed profile expects its own addresses, oldest first, and no open ones", () => {
  const { requests } = setUp();
  requests.add({ requestId: SECOND, to: WORK, url: MAIL, reason: "move" }, "closed");
  requests.add({ requestId: THIRD, to: HOME, url: DOCS, reason: "card" }, "closed");
  requests.add({ requestId: FIRST, to: WORK, url: DOCS, reason: "card" }, "closed");
  requests.add(
    { requestId: "7d3b0f65-2e8a-4c19-b5d4-a1f9036e8c72", to: WORK, url: DOCS, reason: "card" },
    "open",
  );

  expect(requests.expectedBy(WORK)).toEqual([
    { requestId: SECOND, url: MAIL, reason: "move" },
    { requestId: FIRST, url: DOCS, reason: "card" },
  ]);
  expect(requests.expectedBy(HOME)).toEqual([{ requestId: THIRD, url: DOCS, reason: "card" }]);
});

test.each(["done", "refused", "cannot-start", "no-such-profile"] as const)(
  "an address stops being expected as soon as its request ends with %s",
  (result) => {
    const { answers, requests } = setUp();
    requests.add({ requestId: FIRST, to: WORK, url: DOCS, reason: "card" }, "closed");
    requests.add({ requestId: SECOND, to: HOME, url: MAIL, reason: "move" }, "closed");

    requests.settle(FIRST, result);

    expect(answers).toEqual([[FIRST, result]]);
    expect(requests.expectedBy(WORK)).toEqual([]);
    expect(requests.expectedBy(HOME)).toEqual([{ requestId: SECOND, url: MAIL, reason: "move" }]);
  },
);

test("an unconfirmed address is expected until 5 minutes after it was asked for", () => {
  const { answers, requests } = setUp();
  requests.add({ requestId: FIRST, to: WORK, url: DOCS, reason: "card" }, "closed");

  vi.advanceTimersByTime(5 * 60_000 - 1);
  expect(answers).toEqual([[FIRST, "no-answer"]]);
  expect(requests.expectedBy(WORK)).toEqual([{ requestId: FIRST, url: DOCS, reason: "card" }]);

  vi.advanceTimersByTime(1);
  expect(requests.expectedBy(WORK)).toEqual([]);
  expect(answers).toEqual([[FIRST, "no-answer"]]);
});

test.each(["done", "refused", "cannot-start"] as const)(
  "%s after no-answer stops the address being expected and answers nothing",
  (result) => {
    const { answers, requests } = setUp();
    requests.add({ requestId: FIRST, to: WORK, url: DOCS, reason: "card" }, "closed");
    vi.advanceTimersByTime(60_000);

    requests.settle(FIRST, result);

    expect(requests.expectedBy(WORK)).toEqual([]);
    expect(answers).toEqual([[FIRST, "no-answer"]]);
  },
);

test("a second request with an id in use is ignored", () => {
  const { answers, requests } = setUp();
  requests.add({ requestId: FIRST, to: WORK, url: DOCS, reason: "card" }, "closed");
  requests.add({ requestId: FIRST, to: HOME, url: MAIL, reason: "move" }, "open");

  vi.advanceTimersByTime(59_999);
  expect(answers).toEqual([]);
  expect(requests.expectedBy(WORK)).toEqual([{ requestId: FIRST, url: DOCS, reason: "card" }]);
  expect(requests.expectedBy(HOME)).toEqual([]);

  vi.advanceTimersByTime(1);
  requests.add({ requestId: FIRST, to: HOME, url: MAIL, reason: "move" }, "closed");
  vi.advanceTimersByTime(10 * 60_000);
  expect(answers).toEqual([[FIRST, "no-answer"]]);
  expect(requests.expectedBy(HOME)).toEqual([]);
});

test("stopping clears every timer and answers nothing", () => {
  const { answers, requests } = setUp();
  requests.add({ requestId: FIRST, to: WORK, url: DOCS, reason: "card" }, "open");
  requests.add({ requestId: SECOND, to: HOME, url: MAIL, reason: "move" }, "closed");

  requests.stop();

  expect(vi.getTimerCount()).toBe(0);
  expect(answers).toEqual([]);
});
