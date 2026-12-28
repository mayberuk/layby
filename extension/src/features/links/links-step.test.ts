import { newShared, type Shared } from "@layby/shared";
import { afterEach, expect, test } from "vite-plus/test";
import { ask } from "../../chrome/messages";
import { loadSettings, saveSettings } from "../../chrome/settings";
import { type PretendChrome, pretendChrome } from "../../testing/pretend-chrome";
import { startBackground } from "../../tabs/start";
import { linksFeature } from "./feature";
import { linksStep, saveQueue } from "./links-step";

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

test("turning links on waits for every save still unanswered, and isn't dropped", async () => {
  const saves = saveQueue();
  const unanswered = () => {
    let answer!: () => void;
    void saves.add(new Promise<boolean>((resolve) => (answer = () => resolve(true))));
    return answer;
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  let sent = 0;

  const first = unanswered();
  const turnedOn = saves.after(() => Promise.resolve(++sent > 0));
  const second = unanswered();
  // A press the page dropped is answered at once, and mustn't end the wait.
  void saves.add(Promise.resolve(false));
  await settle();
  expect(sent).toBe(0);
  first();
  await settle();
  expect(sent).toBe(0);
  second();

  expect(await turnedOn).toBe(true);
  expect(sent).toBe(1);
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
