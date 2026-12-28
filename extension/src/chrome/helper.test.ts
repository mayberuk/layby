import type { FromHelper } from "@layby/shared/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { type PretendChrome, pretendChrome } from "../testing/pretend-chrome";
import { type HelperEnd, openLine, saveMark } from "./helper";

const OTHER = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";
const others: FromHelper = { type: "others", others: [{ id: OTHER, name: "Home", here: true }] };

let pretend: PretendChrome;
beforeEach(() => void (pretend = pretendChrome()));
afterEach(() => {
  vi.restoreAllMocks();
  pretend.remove();
});

function connect() {
  const heard: FromHelper[] = [];
  const ends: HelperEnd[] = [];
  const line = openLine({
    message: (message) => heard.push(message),
    end: (why) => ends.push(why),
  });
  return { line, heard, ends };
}

test.each(["not-installed", "not-allowed"] as const)(
  "a helper that is %s is reported once, and nothing is thrown",
  async (state) => {
    pretend.helper.is(state);
    const { line, ends } = connect();
    await pretend.settle();
    line.send({ type: "rename", name: "Work" });

    expect(ends).toEqual([state]);
    expect(pretend.helper.received()).toEqual([]);
  },
);

test("a connection Chrome throws at counts as no helper", async () => {
  pretend.helper.is("here");
  pretend.fail("helper.connect");
  const { line, ends } = connect();
  await pretend.settle();
  line.send({ type: "rename", name: "Work" });

  expect(ends).toEqual(["not-installed"]);
});

test("a helper that goes away is reported as stopped, once", async () => {
  pretend.helper.is("here");
  const { ends } = connect();
  await pretend.helper.end();
  await pretend.helper.end();

  expect(ends).toEqual(["stopped"]);
});

test("what Layby sends reaches the helper, and what the helper says reaches Layby", async () => {
  pretend.helper.is("here");
  const { line, heard } = connect();
  line.send({ type: "rename", name: "Work" });
  await pretend.helper.say(others);

  expect(pretend.helper.received()).toEqual([{ type: "rename", name: "Work" }]);
  expect(heard).toEqual([others]);
});

test("a message sent in parts is heard once, whole", async () => {
  pretend.helper.is("here");
  const { heard } = connect();
  const text = JSON.stringify(others);
  const part = (index: number, slice: string) =>
    pretend.helper.say({ type: "part", id: 1, index, count: 2, text: slice } as never);
  await part(0, text.slice(0, 10));
  expect(heard).toEqual([]);
  await part(1, text.slice(10));

  expect(heard).toEqual([others]);
});

test("a message that can't be read is dropped, and logged without what was in it", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  pretend.helper.is("here");
  const { heard } = connect();
  await pretend.helper.say({ type: "surprise", url: "https://acme.example/" } as never);

  expect(heard).toEqual([]);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(String(warn.mock.calls)).not.toContain("acme");
});

test("a line Layby closes hears nothing more", async () => {
  pretend.helper.is("here");
  const { line, heard, ends } = connect();
  line.close();
  await pretend.helper.say(others);
  await pretend.helper.end();
  line.send({ type: "rename", name: "Work" });

  expect({ heard, ends, received: pretend.helper.received() }).toEqual({
    heard: [],
    ends: [],
    received: [],
  });
});

test("the mark is saved where the helper looks for it", async () => {
  await saveMark(OTHER);

  expect(await chrome.storage.local.get("helper.mark")).toEqual({ "helper.mark": OTHER });
});
