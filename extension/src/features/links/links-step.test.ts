import { newShared, type Shared } from "@layby/shared";
import { afterEach, expect, test } from "vite-plus/test";
import { ask } from "../../chrome/messages";
import { loadSettings, saveSettings } from "../../chrome/settings";
import { type PretendChrome, pretendChrome } from "../../testing/pretend-chrome";
import { startBackground } from "../../tabs/start";
import { linksFeature } from "./feature";
import { linksStep } from "./links-step";

test.each([
  [false, "connecting", false, "off"],
  [false, "here", false, "off"],
  [false, "not-installed", false, "off"],
  [false, "connecting", true, "off"],
  [false, "here", true, "off"],
  [false, "not-installed", true, "helper"],
  [false, "not-allowed", true, "helper"],
  [false, "stopped", true, "helper"],
  [false, "old-helper", true, "helper"],
  [false, "old-layby", true, "helper"],
  [true, "connecting", false, "on"],
  [true, "here", false, "on"],
  [true, "not-installed", false, "lost"],
  [true, "not-allowed", false, "lost"],
  [true, "stopped", false, "lost"],
  [true, "old-helper", false, "lost"],
  [true, "old-layby", false, "lost"],
] as const)("links on %s, helper %s, Turn on pressed %s: %s", (linksOn, helper, pressed, step) => {
  expect(linksStep(linksOn, helper, pressed)).toBe(step);
});

let pretend: PretendChrome | undefined;
afterEach(() => pretend?.remove());

test("links turn on and off for this profile, and the rules are kept", async () => {
  const shared: Shared = {
    ...newShared(),
    rules: [
      {
        id: "keebs",
        when: "link",
        any: false,
        conditions: [{ look: "site", value: "keebshop.example" }],
        then: { profile: "home" },
      },
    ],
  };
  const settings = { version: 1 as const, installedAt: 0, profileId: "acme", shared };
  pretend = pretendChrome();
  await saveSettings(settings);
  await pretend.start(() => startBackground([linksFeature]));

  expect(await ask({ do: "links", on: true })).toEqual({ ok: true, undo: null });
  expect(await loadSettings(0)).toEqual({ ...settings, linksOn: true });
  expect(await ask({ do: "links", on: false })).toEqual({ ok: true, undo: null });
  expect(await loadSettings(0)).toEqual({ ...settings, linksOn: false });
});
