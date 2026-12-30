import { afterEach, beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { localArea } from "../testing/local-area";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { watchForNewFiles } from "./new-files";

const MINUTE = 60_000;

let pretend: PretendChrome;
let onDisk: string | null;

beforeEach(() => {
  pretend = pretendChrome();
  onDisk = "2.0.0";
});
afterEach(() => pretend.remove());

const start = () => pretend.start(() => watchForNewFiles(async () => onDisk));
const minutes = (count: number) => pretend.tick(count * MINUTE);

describe("files replaced with another version", () => {
  test.each(["2.0.1", "1.9.9"])(
    "reload Layby at the second look that finds %s",
    async (version) => {
      await start();
      onDisk = version;
      await minutes(1);
      expect(pretend.reloads()).toBe(0);
      await minutes(1);
      expect(pretend.reloads()).toBe(1);
    },
  );

  test("are still noticed when Chrome stops the code between the looks", async () => {
    await start();
    onDisk = "2.0.1";
    await minutes(1);
    pretend.stop();
    await start();
    await minutes(1);
    expect(pretend.reloads()).toBe(1);
  });

  test("wait when the second look comes only seconds after the first", async () => {
    await start();
    onDisk = "2.0.1";
    // The computer sleeps through the first look, which then runs 15 seconds before the next.
    pretend.sleep(MINUTE + 45_000);
    await pretend.tick(15_000);
    expect(pretend.reloads()).toBe(0);
    await minutes(1);
    expect(pretend.reloads()).toBe(1);
  });

  test("wait again when the version changes between the looks", async () => {
    await start();
    onDisk = "2.0.1";
    await minutes(1);
    onDisk = "2.0.2";
    await minutes(1);
    expect(pretend.reloads()).toBe(0);
    await minutes(1);
    expect(pretend.reloads()).toBe(1);
  });
});

test("files that haven't changed, or can't be read, reload nothing", async () => {
  await start();
  await minutes(3);
  onDisk = null;
  await minutes(3);
  expect(pretend.reloads()).toBe(0);
});

test("a reload that didn't bring the version isn't tried again", async () => {
  await start();
  onDisk = "2.0.1";
  await minutes(2);
  await start();
  await minutes(5);
  expect(pretend.reloads()).toBe(1);
});

test("a version that did arrive can be reloaded for again after going back", async () => {
  await start();
  onDisk = "2.0.1";
  await minutes(2);
  pretend.version("2.0.1");
  await start();
  await minutes(1);
  // Someone puts the old files back and presses Reload, then replaces them again.
  pretend.version("2.0.0");
  await start();
  await minutes(2);
  expect(pretend.reloads()).toBe(2);
});

test("doesn't reload when it can't note that it has", async () => {
  await start();
  onDisk = "2.0.1";
  await minutes(1);
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const set = vi.spyOn(localArea(), "set").mockRejectedValue(new Error("The disk is full."));
  await minutes(1);
  set.mockRestore();
  expect(pretend.reloads()).toBe(0);
  expect(logged).toHaveBeenCalledTimes(1);
  logged.mockRestore();
});
