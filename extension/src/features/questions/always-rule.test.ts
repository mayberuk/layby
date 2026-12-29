import { newShared, readRules } from "@layby/shared";
import { describe, expect, test } from "vite-plus/test";
import { alwaysRule } from "./always-rule";

const HOME = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";

test("Always writes a link rule for the exact address, and nothing else", () => {
  expect(alwaysRule("a", "https://acme.example/report?week=3", HOME)).toEqual({
    id: "a",
    when: "link",
    any: false,
    conditions: [
      {
        look: "address",
        value: "acme.example/report?week=3",
        example: "acme.example/report?week=3",
      },
    ],
    then: { profile: HOME },
  });
});

describe("the rule matches", () => {
  const sent = (rule: ReturnType<typeof alwaysRule>, url: string) =>
    readRules({ ...newShared(), rules: [rule] }, true).settle({ url, title: "" }, ["link"]).profile;

  test.each([
    ["a page", "https://acme.example/report", "https://acme.example/reports"],
    ["a home page", "https://acme.example/", "https://acme.example/report"],
    ["an address with a query", "https://acme.example/a?b=1", "https://acme.example/a?b=12"],
    ["a fragment", "https://acme.example/a#top", "https://acme.example/a"],
    ["a star", "https://acme.example/a*b", "https://acme.example/a-b"],
    [
      "a star and signs a pattern reads",
      "https://acme.example/a.b+(c)[d]*?x=$1|2",
      "https://acme.example/aXb+(c)[d]*?x=$1|2",
    ],
    ["a star, at the end only", "https://acme.example/*", "https://acme.example/*/more"],
  ])("%s, and not the page beside it", (_, url, beside) => {
    const rule = alwaysRule("a", url, HOME);
    expect(sent(rule, url)).toBe(HOME);
    expect(sent(rule, beside)).toBeNull();
  });

  test("a starred address too long for a pattern", () => {
    const url = `https://acme.example/*${"a".repeat(1_000)}`;
    expect(sent(alwaysRule("a", url, HOME), url)).toBe(HOME);
  });
});
