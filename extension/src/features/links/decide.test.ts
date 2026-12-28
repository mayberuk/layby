import { newShared, readRules, type Rule } from "@layby/shared";
import { describe, expect, test } from "vite-plus/test";
import type { HelperState } from "../../chrome/session";
import { decide } from "./decide";

const HOME = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";
const FREELANCE = "b1a62452-89df-4450-843c-4e4f82a57864";
const HERE = "8f99b72f-9218-42bf-9876-cb7579adb5a9";
const GONE = "48c177a4-303d-435f-b910-9c90a99199fa";

const others = [
  { id: FREELANCE, name: "Freelance", here: true },
  { id: HOME, name: "Home", here: false },
];
const rule = (site: string, then: Rule["then"], when: Rule["when"] = "link"): Rule => ({
  id: crypto.randomUUID(),
  when,
  any: false,
  conditions: [{ look: "site", value: site }],
  then,
});
const titled = (look: "title" | "title-regex", value: string): Rule => ({
  ...rule("", { profile: HOME }),
  conditions: [{ look, value }],
});
const link = {
  url: "https://birch.example/signed-in",
  title: "Birch",
  asked: "https://acme.example/report",
};
const decided = (rules: Rule[], helper: HelperState = "here") =>
  decide(link, readRules({ ...newShared(), rules }, true), { helper, others });

describe("a link from another app", () => {
  test.each<[string, Rule[], string | null]>([
    ["goes where a rule for its page says", [rule("birch.example", { profile: HOME })], HOME],
    [
      "goes where a rule for the clicked address says",
      [rule("acme.example", { profile: HOME })],
      HOME,
    ],
    [
      "goes by its page before the clicked address",
      [rule("acme.example", { profile: FREELANCE }), rule("birch.example", { profile: HOME })],
      HOME,
    ],
    [
      "stays when its page belongs here, whatever the clicked address says",
      [rule("acme.example", { profile: HOME }), rule("birch.example", { profile: HERE })],
      null,
    ],
    [
      "goes where the higher of two rules says",
      [rule("birch.example", { profile: FREELANCE }), rule("birch.example", { profile: HOME })],
      FREELANCE,
    ],
    [
      "goes where a lower rule says when the higher one names no profile",
      [rule("birch.example", { pin: true }), rule("birch.example", { profile: HOME })],
      HOME,
    ],
    ["stays when no rule matches", [rule("cedar.example", { profile: HOME })], null],
    ["stays when its rule names this profile", [rule("birch.example", { profile: HERE })], null],
    [
      "stays when its rule names a profile that's gone",
      [rule("birch.example", { profile: GONE }), rule("birch.example", { profile: HOME })],
      null,
    ],
    [
      "stays when only a tab rule names a profile",
      [rule("birch.example", { profile: HOME }, "tab")],
      null,
    ],
    ["stays when only a rule for its title matches", [titled("title", "birch")], null],
    ["stays when only a regex for its title matches", [titled("title-regex", "^Birch$")], null],
    [
      "goes where a lower rule says when the higher one looks at the title",
      [titled("title", "birch"), rule("birch.example", { profile: FREELANCE })],
      FREELANCE,
    ],
  ])("%s", (_, rules, to) => {
    expect(decided(rules)).toBe(to);
  });

  test.each<HelperState>([
    "connecting",
    "not-installed",
    "not-allowed",
    "stopped",
    "old-helper",
    "old-layby",
  ])("stays while the helper is %s", (helper) => {
    expect(decided([rule("birch.example", { profile: HOME })], helper)).toBeNull();
  });
});
