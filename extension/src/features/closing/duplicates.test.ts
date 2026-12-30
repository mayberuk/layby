import { newSettings, newShared, type Shared } from "@layby/shared";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { ask } from "../../chrome/messages";
import { saveSettings } from "../../chrome/settings";
import { openStore } from "../../chrome/store";
import * as chromeTabs from "../../chrome/tabs";
import background from "../../entrypoints/background";
import { type PretendChrome, type PretendTab, pretendChrome } from "../../testing/pretend-chrome";

const NOON = Date.UTC(2026, 11, 29, 12);
const HOUR = 60 * 60_000;
const MINUTE = 60_000;
const ADDRESS = "https://acme.example/issue?id=1";
const OTHER = "https://acme.example/issue?id=2";
const FRONT = "https://birch.example/";

let pretend: PretendChrome;

afterEach(() => {
  pretend.remove();
  vi.restoreAllMocks();
});

const start = () => pretend.start(() => background.main());

async function begin(
  tabs: PretendTab[] = [{ url: FRONT }, { url: ADDRESS }],
  options: { access?: boolean; linksOn?: boolean; shared?: Partial<Shared> } = {},
) {
  pretend = pretendChrome({ now: NOON, windows: [tabs] });
  pretend.pageAccess(options.access ?? true);
  await saveSettings({
    ...newSettings(NOON - 30 * 24 * HOUR),
    linksOn: options.linksOn ?? false,
    shared: { ...newShared(), dormantAfter: null, closeAfter: null, ...options.shared },
  });
  await start();
}

const open = async () => (await openStore()).open();
const closed = async () => (await openStore()).closed();
const copies = () => pretend.tabs().filter(({ url }) => url === ADDRESS);

async function newerCopy() {
  const [older] = copies();
  if (!older) throw new Error("No original tab.");
  const original = (await open()).find(({ tabId }) => tabId === older.tabId)!;
  await pretend.tick(MINUTE);
  const newer = await pretend.person.open(ADDRESS, { active: false });
  return { original, newer };
}

test("the less recently used copy closes at one unused hour and is listed as a duplicate", async () => {
  await begin([{ url: FRONT }, { url: ADDRESS }, { url: OTHER }]);
  const { original, newer } = await newerCopy();
  await pretend.tick(HOUR - MINUTE - 1);
  expect(copies()).toHaveLength(2);
  expect(await closed()).toEqual([]);

  await pretend.tick(1);
  expect(copies().map(({ tabId }) => tabId)).toEqual([newer]);
  expect(pretend.tabs().some(({ url }) => url === OTHER)).toBe(true);
  expect(await closed()).toMatchObject([
    { key: original.key, url: ADDRESS, why: { kind: "duplicate" }, closedAt: NOON + HOUR },
  ]);
});

test("disabling duplicate closing leaves both tabs open", async () => {
  await begin(undefined, { shared: { closesDuplicates: false } });
  await newerCopy();
  await pretend.tick(2 * HOUR);
  expect(copies()).toHaveLength(2);
  expect(await closed()).toEqual([]);
});

test.each([
  ["no website access", false, [false], "unknown"],
  ["typed text", true, [true], "text"],
] as const)("a duplicate with %s waits for a decision", async (_, access, frames, why) => {
  await begin(undefined, { access });
  const { original } = await newerCopy();
  pretend.frames(original.tabId, [...frames]);
  await pretend.tick(HOUR - MINUTE);
  expect(copies()).toHaveLength(2);
  expect((await open()).find(({ key }) => key === original.key)?.waiting).toMatchObject({ why });
  expect(await closed()).toEqual([]);

  const result = await ask({ do: "close-waiting" });
  expect(result).toMatchObject({ ok: true, undo: expect.any(String) });
  expect(await closed()).toMatchObject([{ key: original.key, why: { kind: "duplicate" } }]);
  if (!result.ok || !result.undo) throw new Error("Expected Undo.");
  expect(await ask({ do: "undo", id: result.undo })).toEqual({ ok: true, undo: null });
  await pretend.tick(2 * HOUR);
  expect(copies()).toHaveLength(2);
});

test("Open another copy keeps both copies through their idle deadlines", async () => {
  await begin(undefined, { linksOn: true });
  await pretend.tick(MINUTE);
  await pretend.person.fromApp(ADDRESS);
  const [original] = copies();
  expect(original && pretend.cardOn(original.tabId)?.kind).toBe("open-already");
  if (!original) throw new Error("No original tab.");
  expect(await pretend.answerCard(original.tabId, "another-copy")).toEqual({
    ok: true,
    undo: null,
  });
  await pretend.person.go(pretend.tabs().find(({ url }) => url === FRONT)!.tabId);
  await pretend.tick(2 * HOUR);
  expect(copies()).toHaveLength(2);
});

test("an intentional copy stays protected if the worker stops just after opening it", async () => {
  await begin(undefined, { linksOn: true });
  await pretend.tick(MINUTE);
  await pretend.person.fromApp(ADDRESS);
  const [original] = copies();
  if (!original) throw new Error("No original tab.");
  pretend.stopAt("tabs.create", "after");
  await expect(pretend.answerCard(original.tabId, "another-copy")).rejects.toThrow(
    "message channel closed",
  );
  expect(copies()).toHaveLength(2);

  await start();
  const copy = copies().find(({ tabId }) => tabId !== original.tabId)!;
  expect((await open()).find(({ tabId }) => tabId === copy.tabId)?.askedForCopy).toBe(true);
  await pretend.person.close(original.tabId);
  await pretend.person.open(ADDRESS, { active: true });
  await pretend.person.go(pretend.tabs().find(({ url }) => url === FRONT)!.tabId);
  await pretend.tick(2 * HOUR);
  expect(copies().some(({ tabId }) => tabId === copy.tabId)).toBe(true);
});

test("a failed save leaves the duplicate open, and a retry closes it", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  await begin();
  const { original } = await newerCopy();
  pretend.fail("save", "The disk is full.");
  await pretend.tick(HOUR - MINUTE);
  expect(logged).toHaveBeenCalledTimes(1);
  expect(copies()).toHaveLength(2);
  expect(await closed()).toEqual([]);
  await pretend.tick(MINUTE);
  expect(await closed()).toMatchObject([{ key: original.key, why: { kind: "duplicate" } }]);
});

test.each([
  ["save", 2],
  ["tabs.remove", 1],
] as const)("a worker stop after %s leaves each tab recorded once", async (call, liveCopies) => {
  await begin();
  const { original, newer } = await newerCopy();
  pretend.stopAt(call, "after");
  await pretend.tick(HOUR - MINUTE);
  expect(copies()).toHaveLength(liveCopies);

  await start();
  expect(copies().map(({ tabId }) => tabId)).toEqual([newer]);
  expect((await open()).filter(({ url }) => url === ADDRESS)).toMatchObject([{ tabId: newer }]);
  expect(await closed()).toMatchObject([{ key: original.key, why: { kind: "duplicate" } }]);
});

test.each(["pinned", "kept", "current", "audible"] as const)(
  "the duplicate stays open when it becomes %s after the timer was set",
  async (protection) => {
    await begin();
    const { original, newer } = await newerCopy();
    await pretend.tick(HOUR - MINUTE - 1);
    switch (protection) {
      case "pinned":
        await pretend.person.pin(original.tabId, true);
        break;
      case "kept":
        await ask({ do: "keep", key: original.key, kept: true });
        break;
      case "current":
        await pretend.person.go(original.tabId);
        break;
      case "audible":
        await pretend.person.sound(original.tabId, true);
        break;
    }
    await pretend.tick(1);
    expect(new Set(copies().map(({ tabId }) => tabId))).toEqual(new Set([original.tabId, newer]));
    expect(await closed()).toEqual([]);
  },
);

test("a duplicate that is already gone at removal is listed once", async () => {
  await begin();
  const { original, newer } = await newerCopy();
  const unload = chromeTabs.unloadTab;
  vi.spyOn(chromeTabs, "unloadTab").mockImplementationOnce(async (tabId) => {
    void pretend.person.close(tabId);
    return unload(tabId);
  });
  await pretend.tick(HOUR - MINUTE);
  expect(copies().map(({ tabId }) => tabId)).toEqual([newer]);
  expect(await closed()).toMatchObject([{ key: original.key, why: { kind: "duplicate" } }]);
});

test("a copy stays open if the other tab goes away before removal", async () => {
  await begin();
  const { original, newer } = await newerCopy();
  const unload = chromeTabs.unloadTab;
  vi.spyOn(chromeTabs, "unloadTab").mockImplementationOnce(async (tabId) => {
    void pretend.person.close(newer);
    return unload(tabId);
  });
  await pretend.tick(HOUR - MINUTE);
  expect(copies()).toHaveLength(1);
  expect((await open()).filter(({ url }) => url === ADDRESS)).toMatchObject([
    { key: original.key },
  ]);
  expect(await closed()).toMatchObject([{ why: { kind: "person" } }]);
});

test("Undo in Closed tabs puts the copy back in its previous place, group and state", async () => {
  await begin([
    { url: FRONT },
    { url: ADDRESS, group: { title: "Work" } },
    { url: OTHER, group: { title: "Work" } },
  ]);
  const { original, newer } = await newerCopy();
  await pretend.tick(HOUR - MINUTE);
  expect(copies().map(({ tabId }) => tabId)).toEqual([newer]);

  expect(await ask({ do: "reopen", key: original.key, windowId: original.windowId })).toMatchObject(
    {
      ok: true,
    },
  );
  await pretend.tick(2 * HOUR);
  const restored = (await open()).find(({ key }) => key === original.key);
  expect(restored).toMatchObject({
    state: "open",
    url: ADDRESS,
    windowId: original.windowId,
    index: 1,
    group: original.group,
    movedByHand: true,
    active: false,
    pinned: false,
    askedForCopy: true,
  });
  expect(copies()).toHaveLength(2);
  expect(await closed()).toEqual([]);
});
