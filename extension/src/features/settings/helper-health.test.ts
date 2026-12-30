import { describe, expect, test } from "vite-plus/test";
import type { HelperState, ProfilesView } from "../../chrome/session";
import { healthOf, profilesAlike, shortVersion } from "./helper-health";

const view = (helper: HelperState, can?: string[]): ProfilesView => ({ helper, others: [], can });

test.each<[HelperState, string[] | undefined, string]>([
  ["not-installed", undefined, "missing"],
  ["not-allowed", undefined, "missing"],
  ["here", ["search"], "working"],
  ["here", [], "old"],
  ["here", undefined, "old"],
  ["old-helper", undefined, "old"],
  ["stopped", undefined, "silent"],
  ["connecting", undefined, "connecting"],
])("a helper that is %s and can %j shows as %s", (helper, can, health) => {
  expect(healthOf(view(helper, can))).toBe(health);
});

test("versions are shown without their last number, and none means version 1", () => {
  expect(shortVersion("2.0.0")).toBe("2.0");
  expect(shortVersion(undefined)).toBe("1.0");
});

describe("how many profiles run the same Layby", () => {
  const home = { id: "h", name: "Home", here: true };
  const freelance = { id: "f", name: "Freelance", here: true };
  const working = (others: ProfilesView["others"]): ProfilesView => ({
    helper: "here",
    can: ["search"],
    others,
  });

  test("counts this one with the others while all are open", () => {
    expect(profilesAlike(working([home, freelance]))).toBe(3);
  });

  test("is unknown with a closed profile, no other profile or an old helper", () => {
    expect(profilesAlike(working([home, { ...freelance, here: false }]))).toBeNull();
    expect(profilesAlike(working([]))).toBeNull();
    expect(profilesAlike({ helper: "here", others: [home] })).toBeNull();
  });
});
