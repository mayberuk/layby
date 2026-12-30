import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { startBackground } from "../tabs/start";
import { localArea } from "../testing/local-area";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { isLater } from "./later";

let pretend: PretendChrome;

beforeEach(() => {
  pretend = pretendChrome();
  pretend.helper.is("here");
});
afterEach(() => pretend.remove());

async function connect(): Promise<void> {
  await pretend.start(() => startBackground());
  await pretend.helper.say({
    type: "welcome",
    protocol: 1,
    others: [],
    shared: null,
    expect: [],
  });
}
const update = (version: string) => pretend.helper.say({ type: "update", version });

test("a newer Layby in another profile reloads this one", async () => {
  await connect();
  await update("2.0.1");
  expect(pretend.reloads()).toBe(1);
});

test("a reload that didn't bring the newer version isn't tried again", async () => {
  await connect();
  await update("2.0.1");
  await connect();
  await update("2.0.1");
  expect(pretend.reloads()).toBe(1);
});

test("a still newer version is tried once more", async () => {
  await connect();
  await update("2.0.1");
  await connect();
  await update("2.1.0");
  expect(pretend.reloads()).toBe(2);
});

test("its own version, or an older one, reloads nothing", async () => {
  await connect();
  await update("2.0.0");
  await update("1.9.9");
  expect(pretend.reloads()).toBe(0);
});

test("doesn't reload when it can't note that it has", async () => {
  await connect();
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const set = vi.spyOn(localArea(), "set").mockRejectedValue(new Error("The disk is full."));
  await update("2.0.1");
  set.mockRestore();
  expect(pretend.reloads()).toBe(0);
  expect(logged).toHaveBeenCalledTimes(1);
  logged.mockRestore();
});

test.each([
  ["2.0.1", "2.0.0", true],
  ["2.10.0", "2.9.0", true],
  ["3.0", "2.9.9", true],
  ["2.0.0.1", "2.0.0", true],
  ["2.0", "2.0.0", false],
  ["2.0.0", "2.0.0", false],
  ["1.9.9", "2.0.0", false],
])("is %s later than %s", (version, than, later) => {
  expect(isLater(version, than)).toBe(later);
});
