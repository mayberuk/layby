import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import type { Card } from "../../tabs/messages";
import type { OpenTab } from "../../tabs/saved-tab";
import { cantOpen, cardText, countdown, questionCard } from "./card-state";
import { LinkCard } from "./LinkCard";

describe("the countdown", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function start() {
    const end = vi.fn();
    return { end, clock: countdown(end) };
  }

  test("ends at 8 seconds and not before", () => {
    const { end } = start();

    vi.advanceTimersByTime(7999);
    expect(end).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1);
    expect(end).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(end).toHaveBeenCalledTimes(1);
  });

  test.each(["pointer", "focus", "answer"] as const)(
    "resumes with the time left after a hold for %s",
    (by) => {
      const { end, clock } = start();

      vi.advanceTimersByTime(3000);
      clock.hold(by, true);
      vi.advanceTimersByTime(60_000);
      expect(end).toHaveBeenCalledTimes(0);
      clock.hold(by, false);
      vi.advanceTimersByTime(4999);
      expect(end).toHaveBeenCalledTimes(0);
      vi.advanceTimersByTime(1);
      expect(end).toHaveBeenCalledTimes(1);
    },
  );

  test("still waits while the focus is there after the pointer leaves", () => {
    const { end, clock } = start();

    clock.hold("pointer", true);
    clock.hold("focus", true);
    clock.hold("pointer", false);
    vi.advanceTimersByTime(60_000);

    expect(end).toHaveBeenCalledTimes(0);
  });

  test("never ends once stopped, even when a hold is let go", () => {
    const { end, clock } = start();

    clock.stop();
    clock.hold("pointer", true);
    clock.hold("pointer", false);
    vi.advanceTimersByTime(60_000);

    expect(end).toHaveBeenCalledTimes(0);
  });
});

test.each([
  ["a 401 answer", "Payments roadmap", 401, true],
  ["a 403 answer", "Payments roadmap", 403, true],
  ["a title asking for access", "You need access", 200, true],
  ["a denied title in capitals", "ACCESS DENIED", null, true],
  ["a forbidden title with the status code", "403 Forbidden", null, true],
  ["a guide to a forbidden response", "How to fix 403 Forbidden in nginx", 200, false],
  ["access control documentation", "Access control - Acme docs", 200, false],
  ["an article starting with the status code", "403 Forbidden in nginx", 200, false],
  ["a guide starting with the access prompt", "Request access to your Acme workspace", 200, false],
  ["a 404 answer", "Page not found", 404, false],
  ["a sign-in page", "Sign in", 200, false],
  ["a longer number", "4030 results", null, false],
  ["the words later in the title", "Why was access denied?", 200, false],
])("%s decides whether the page can't be opened", (_, title, status, expected) => {
  expect(cantOpen({ title, status })).toBe(expected);
});

const others = [
  { id: "f", name: "Freelance" },
  { id: "h", name: "Home" },
];

const wrong: Card = {
  key: "k",
  kind: "wrong",
  here: "Acme",
  others,
  to: "f",
  stays: false,
};

test("the page card announces its question as a status", () => {
  const markup = renderToStaticMarkup(
    createElement(LinkCard, { card: wrong, onAnswer: async () => null }),
  );
  expect(markup).toMatch(/<section\b[^>]*role="status"/);
});

test.each<[string, Card, string, string]>([
  ["wrong", wrong, "Wrong profile?", "This opened in Acme. Move it to:"],
  [
    "no access",
    { ...wrong, stays: true },
    "Wrong profile?",
    "Acme can’t open this page. Move it to:",
  ],
  [
    "moved",
    { key: "k", kind: "moved", here: "Freelance" },
    "Moved to Freelance",
    "Open this page there every time?",
  ],
  [
    "rule saved",
    { key: "k", kind: "rule-saved", here: "Freelance" },
    "Rule saved",
    "This page opens in Freelance from now on.",
  ],
  [
    "already open",
    { key: "k", kind: "open-already" },
    "This was already open",
    "You’re on that tab now, where you left it.",
  ],
  ["wrong, unnamed", { ...wrong, here: "" }, "Wrong profile?", "Opened here. Move it to:"],
  [
    "no access, unnamed",
    { ...wrong, here: "", stays: true },
    "Wrong profile?",
    "Can’t be opened here. Move it to:",
  ],
  [
    "moved, unnamed",
    { key: "k", kind: "moved", here: "" },
    "Moved here",
    "Open this page here every time?",
  ],
  [
    "rule saved, unnamed",
    { key: "k", kind: "rule-saved", here: "" },
    "Rule saved",
    "This page opens here from now on.",
  ],
])("the %s card says what the mock says", (_, card, title, line) => {
  expect(cardText(card)).toEqual({ title, line });
});

describe("the card for a question", () => {
  const profiles = others.map((other) => ({ ...other, here: true }));
  const tab = (question?: OpenTab["question"], title = "Offsite ideas") =>
    ({ key: "k", title, question }) as OpenTab;
  const asked = { kind: "wrong" as const, url: "https://docs.example.com/offsite", at: 1 };

  test("there is none without a question", () => {
    expect(questionCard(tab(), profiles)).toBeNull();
  });

  test("there is no wrong-profile card without another profile", () => {
    expect(questionCard(tab(asked), [])).toBeNull();
  });

  test.each([
    ["the profile the question names", "h", "h"],
    ["the first profile when none is named", undefined, "f"],
    ["the first profile when the named one is gone", "gone", "f"],
  ])("offers %s", (_, to, expected) => {
    expect(questionCard(tab({ ...asked, to }), profiles)).toEqual({
      key: "k",
      kind: "wrong",
      here: "",
      others,
      to: expected,
      stays: false,
    });
  });

  test("says the page can't be opened from its title", () => {
    expect(questionCard(tab(asked, "You need access"), profiles)).toMatchObject({ stays: true });
  });

  test.each(["moved", "rule-saved"] as const)("builds the %s card", (kind) => {
    expect(questionCard(tab({ ...asked, kind }), [])).toEqual({ key: "k", kind, here: "" });
  });

  test("builds the already-open card", () => {
    expect(questionCard(tab({ ...asked, kind: "open-already" }), [])).toEqual({
      key: "k",
      kind: "open-already",
    });
  });
});
