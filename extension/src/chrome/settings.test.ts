import { newSettings, newShared } from "@layby/shared";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { type Changed, onChanged } from "./changes";
import { loadSettings, saveSettings } from "./settings";

const FIRST = 1000;
const LATER = 2000;

let pretend: PretendChrome;
beforeEach(() => {
  pretend = pretendChrome();
});
afterEach(() => pretend.remove());

const stored = () => chrome.storage.local.get();

test("the first run saves when Layby was installed, and nothing else", async () => {
  const settings = { version: 1 as const, installedAt: FIRST, shared: newShared() };
  expect(await loadSettings(FIRST)).toEqual(settings);
  expect(await stored()).toEqual({ settings });
});

test("later runs read back what was saved", async () => {
  await saveSettings({ version: 1 as const, installedAt: FIRST, shared: newShared() });
  expect(await loadSettings(LATER)).toEqual({
    version: 1 as const,
    installedAt: FIRST,
    shared: newShared(),
  });
  expect(await stored()).toEqual({
    settings: { version: 1 as const, installedAt: FIRST, shared: newShared() },
  });
});

test.each([
  ["from a newer version", { version: 2, installedAt: FIRST, shared: { rules: ["Orders"] } }],
  ["with a field missing", { version: 1 }],
  ["that aren't an object", "lost"],
  ["that are empty", null],
])("settings %s are kept as they are, and new ones take over", async (_, broken) => {
  await chrome.storage.local.set({ settings: broken });
  const settings = { version: 1 as const, installedAt: LATER, shared: newShared() };
  expect(await loadSettings(LATER)).toEqual(settings);
  expect(await stored()).toEqual({ settings, "settings.broken": broken });

  expect(await loadSettings(LATER + 1000)).toEqual(settings);
  expect(await stored()).toEqual({ settings, "settings.broken": broken });
});

test("settings that can't be saved are an error, and the broken ones stay", async () => {
  await chrome.storage.local.set({ settings: "lost" });
  pretend.fail("storage.set", "The disk is full.");
  await expect(loadSettings(LATER)).rejects.toThrow("The disk is full.");
  expect(await stored()).toEqual({ settings: "lost" });
});

test("saving tells the pages that settings changed, once they're saved", async () => {
  const heard = Promise.withResolvers<unknown>();
  const stop = onChanged(
    (changed) => void chrome.storage.local.get().then((saved) => heard.resolve({ changed, saved })),
  );
  const settings = newSettings(FIRST);

  await saveSettings(settings);

  await expect(heard.promise).resolves.toEqual({ changed: "settings", saved: { settings } });
  stop();
});

test("a save that fails tells the pages nothing", async () => {
  const heard: Changed[] = [];
  const stop = onChanged((changed) => heard.push(changed));
  pretend.fail("storage.set", "The disk is full.");

  await expect(saveSettings(newSettings(FIRST))).rejects.toThrow("The disk is full.");
  await pretend.settle();

  expect(heard).toEqual([]);
  stop();
});
