import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { type Changed, onChanged } from "./changes";
import { loadWatch, saveWatch } from "./watch";

const watch = { awakeSince: 1000, editedAt: 2000, dueAt: 3000 };

let pretend: PretendChrome;
beforeEach(() => {
  pretend = pretendChrome();
});
afterEach(() => pretend.remove());

const stored = () => chrome.storage.local.get();

async function heardDuring(work: () => Promise<unknown>): Promise<Changed[]> {
  const heard: Changed[] = [];
  const stop = onChanged((changed) => heard.push(changed));
  await work();
  await pretend.settle();
  stop();
  return heard;
}

test.each([watch, { ...watch, dueAt: null }])("reads back what was saved: %o", async (saved) => {
  await saveWatch(saved);
  expect(await stored()).toEqual({ watch: saved });
  expect(await loadWatch(9000)).toEqual(saved);
});

test("the first time, the computer woke and the rules changed now, and that's kept", async () => {
  const first = { awakeSince: 5000, editedAt: 5000, dueAt: null };
  expect(await loadWatch(5000)).toEqual(first);
  expect(await loadWatch(9000)).toEqual(first);
  expect(await stored()).toEqual({ watch: first });
});

test.each([
  ["with a field missing", { awakeSince: 1000, editedAt: 2000 }],
  ["with a time that isn't a number", { ...watch, awakeSince: "today" }],
  ["that is empty", null],
])("one %s is kept as it was, and everything counts from now", async (_, broken) => {
  await chrome.storage.local.set({ watch: broken });
  const fresh = { awakeSince: 5000, editedAt: 5000, dueAt: null };
  expect(await loadWatch(5000)).toEqual(fresh);
  expect(await stored()).toEqual({ watch: fresh, "watch.broken": broken });
});

test("saving tells the pages, and a save that fails tells them nothing", async () => {
  expect(await heardDuring(() => saveWatch(watch))).toEqual(["settings"]);
  pretend.fail("storage.set", "The disk is full.");
  const heard = await heardDuring(() =>
    expect(saveWatch({ ...watch, dueAt: 1 })).rejects.toThrow("The disk is full."),
  );
  expect(heard).toEqual([]);
  expect(await stored()).toEqual({ watch });
});
