import { newShared, type Shared } from "@layby/shared";
import { afterEach, expect, test } from "vite-plus/test";
import { ask } from "../../chrome/messages";
import { loadSettings, saveSettings } from "../../chrome/settings";
import { type PretendChrome, pretendChrome } from "../../testing/pretend-chrome";
import { startBackground } from "../../tabs/start";
import { linksFeature } from "./feature";
import { linksSetupFrom, linksStep, saveQueue } from "./links-step";

test.each([
  ["links", "links"],
  ["added=2&undo=new-rules&links", "links"],
  ["helper", "helper"],
  ["added=2&undo=new-rules", null],
])("the Rules fragment %s opens setup %s", (fragment, setup) => {
  expect(linksSetupFrom(new URLSearchParams(fragment))).toBe(setup);
});

test("after adding rules, the Links section shows the next setup step", () => {
  const setup = linksSetupFrom(new URLSearchParams("added=2&links"));
  expect(linksStep(false, "not-installed", setup, false)).toBe("helper");
  expect(linksStep(false, "here", setup, false)).toBe("access");
});

test.each([
  [false, "connecting", false, false, "off"],
  [false, "here", false, false, "off"],
  [false, "not-installed", false, false, "off"],
  [false, "connecting", true, false, "off"],
  // Chrome's warning comes only after Layby's explanation, once the helper is there.
  [false, "here", true, false, "access"],
  [false, "here", true, undefined, "off"],
  [false, "here", true, true, "off"],
  [false, "not-installed", true, false, "helper"],
  [false, "not-installed", true, true, "helper"],
  [false, "not-allowed", true, false, "helper"],
  [false, "stopped", true, false, "helper"],
  [false, "old-helper", true, false, "helper"],
  [false, "old-layby", true, false, "helper"],
  [true, "connecting", false, false, "on"],
  [true, "here", false, false, "on"],
  [true, "here", true, false, "on"],
  [true, "not-installed", false, false, "lost"],
  [true, "not-allowed", false, false, "lost"],
  [true, "stopped", false, false, "lost"],
  [true, "old-helper", false, false, "lost"],
  [true, "old-layby", false, false, "lost"],
] as const)(
  "links on %s, helper %s, Turn on pressed %s, website access %s: %s",
  (linksOn, helper, pressed, access, step) => {
    expect(linksStep(linksOn, helper, pressed ? "turn-on" : null, access)).toBe(step);
  },
);

test.each([
  [false, "not-installed", "helper"],
  [true, "not-installed", "helper"],
  [false, "here", "off"],
  [true, "here", "on"],
] as const)("helper setup with links on %s and helper %s shows %s", (linksOn, helper, step) => {
  expect(linksStep(linksOn, helper, "helper", false)).toBe(step);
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
