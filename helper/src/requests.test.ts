import type { Result } from "@layby/shared/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { createRequests } from "./requests";

const ACME = "3f6c1a9e-5b2d-4c7a-9e41-8a2f0d6b7c13";
const FREELANCE = "b81d4e27-0c95-4f3a-a6d2-71e9c5b08f44";

const FIRST = "9a4e7c31-2f68-4d15-bc09-5e83a1d70b62";
const SECOND = "c25b90f8-7a13-4e6c-8d54-0f1b6e29a3d7";
const THIRD = "6d07f5a2-e349-4b81-97c6-2ab4830c5e9f";

const first = { requestId: FIRST, to: ACME, url: "https://acme.example/one" };
const second = { requestId: SECOND, to: FREELANCE, url: "https://acme.example/two" };
const third = { requestId: THIRD, to: ACME, url: "https://acme.example/three" };

const listed = ({ requestId, url }: typeof first) => ({ requestId, url });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function started() {
  const answers: [string, Result][] = [];
  const requests = createRequests((requestId, result) => answers.push([requestId, result]));
  return { requests, answers };
}

test.each([
  { kind: "open" as const, limit: 10_000 },
  { kind: "closed" as const, limit: 60_000 },
])("a $kind profile has $limit ms to answer", ({ kind, limit }) => {
  const { requests, answers } = started();
  requests.add(first, kind);

  vi.advanceTimersByTime(limit - 1);
  expect(answers).toEqual([]);

  vi.advanceTimersByTime(1);
  expect(answers).toEqual([[FIRST, "no-answer"]]);
});

test.each([
  { kind: "open" as const, result: "done" as const, later: "refused" as const },
  { kind: "open" as const, result: "refused" as const, later: "done" as const },
  { kind: "closed" as const, result: "done" as const, later: "cannot-start" as const },
  { kind: "closed" as const, result: "cannot-start" as const, later: "done" as const },
  { kind: "closed" as const, result: "no-answer" as const, later: "refused" as const },
])("only the first result of a $kind request counts: $result", ({ kind, result, later }) => {
  const { requests, answers } = started();
  requests.add(first, kind);

  requests.settle(FIRST, result);
  requests.settle(FIRST, later);
  vi.advanceTimersByTime(300_000);

  expect(answers).toEqual([[FIRST, result]]);
});

test("a result for an unknown request is ignored", () => {
  const { requests, answers } = started();
  requests.add(first, "open");

  requests.settle(SECOND, "done");

  expect(answers).toEqual([]);
});

test("a profile that leaves ends its open requests and keeps those starting it", () => {
  const { requests, answers } = started();
  const fourth = { ...first, requestId: "e1f83b6c-4a27-49d0-b35e-c76a0d918524" };
  requests.add(first, "open");
  requests.add(second, "open");
  requests.add(third, "closed");
  requests.add(fourth, "open");

  requests.left(ACME);

  expect(answers).toEqual([
    [FIRST, "no-answer"],
    [fourth.requestId, "no-answer"],
  ]);
  expect(requests.expectedBy(ACME)).toEqual([listed(third)]);

  requests.settle(THIRD, "done");
  requests.settle(SECOND, "done");
  expect(answers.slice(2)).toEqual([
    [THIRD, "done"],
    [SECOND, "done"],
  ]);
});

test("each closed profile is expected to open its own addresses, oldest first", () => {
  const { requests } = started();
  requests.add(first, "closed");
  requests.add(second, "closed");
  requests.add(third, "closed");

  expect(requests.expectedBy(ACME)).toEqual([listed(first), listed(third)]);
  expect(requests.expectedBy(FREELANCE)).toEqual([listed(second)]);
});

test("an address for an open profile is never expected", () => {
  const { requests } = started();
  requests.add(first, "open");

  expect(requests.expectedBy(ACME)).toEqual([]);
});

test("an unconfirmed address is expected for 5 minutes from the request", () => {
  const { requests, answers } = started();
  requests.add(first, "closed");

  vi.advanceTimersByTime(299_999);
  expect(answers).toEqual([[FIRST, "no-answer"]]);
  expect(requests.expectedBy(ACME)).toEqual([listed(first)]);

  vi.advanceTimersByTime(1);
  expect(requests.expectedBy(ACME)).toEqual([]);
  expect(answers).toEqual([[FIRST, "no-answer"]]);
});

test.each(["done", "refused", "cannot-start", "no-such-profile"] as const)(
  "an address stops being expected at once after %s",
  (result) => {
    const { requests } = started();
    requests.add(first, "closed");
    requests.add(third, "closed");

    requests.settle(FIRST, result);

    expect(requests.expectedBy(ACME)).toEqual([listed(third)]);
  },
);

test("a done after no-answer ends the wait for the address and answers nothing", () => {
  const { requests, answers } = started();
  requests.add(first, "closed");
  vi.advanceTimersByTime(60_000);

  requests.settle(FIRST, "done");

  expect(requests.expectedBy(ACME)).toEqual([]);
  expect(answers).toEqual([[FIRST, "no-answer"]]);
});

test("a repeated id is ignored and does not restart the clock", () => {
  const { requests, answers } = started();
  requests.add(first, "open");
  vi.advanceTimersByTime(6_000);

  requests.add({ ...second, requestId: FIRST }, "closed");

  expect(requests.expectedBy(FREELANCE)).toEqual([]);
  vi.advanceTimersByTime(4_000);
  expect(answers).toEqual([[FIRST, "no-answer"]]);
});

test("an id stays in use while its address is still expected", () => {
  const { requests, answers } = started();
  requests.add(first, "closed");
  vi.advanceTimersByTime(60_000);

  requests.add({ ...second, requestId: FIRST }, "closed");
  vi.advanceTimersByTime(60_000);

  expect(requests.expectedBy(ACME)).toEqual([listed(first)]);
  expect(requests.expectedBy(FREELANCE)).toEqual([]);
  expect(answers).toEqual([[FIRST, "no-answer"]]);
});

test("stop clears every timer and answers nothing", () => {
  const { requests, answers } = started();
  requests.add(first, "open");
  requests.add(third, "closed");

  requests.stop();

  expect(vi.getTimerCount()).toBe(0);
  requests.settle(FIRST, "done");
  expect(requests.expectedBy(ACME)).toEqual([]);
  expect(answers).toEqual([]);
});
