import { expect } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { FromHelper, SharedCopy } from "@layby/shared/protocol";

import helperPackage from "../package.json" with { type: "json" };

import { test } from "./profiles";

// A closed profile has 60 seconds to answer, so a test must be allowed longer than that.
test.slow();
const poll = expect.configure({ timeout: 0 }).poll;

type Member = {
  id: string;
  name: string;
  received(): Promise<({ type: string } | Extract<FromHelper, { type: "welcome" | "others" }>)[]>;
  tabs(): Promise<string[]>;
};

/** The newest list of other profiles that a profile was sent. */
async function others(member: Member) {
  const lists = (await member.received()).flatMap((message) =>
    "others" in message ? [message.others] : [],
  );
  return lists.at(-1);
}

async function sees(member: Member, other: Member, here: boolean) {
  await poll(() => others(member)).toEqual([{ id: other.id, name: other.name, here }]);
}

async function copiesOf(member: Member, url: string) {
  let addresses: string[] = [];
  // A new tab has no address for a moment.
  await poll(async () => (addresses = await member.tabs())).not.toContain("");
  return addresses.filter((address) => address === url).length;
}

test("two profiles find each other, and one opens an address in the other @smoke", async ({
  profiles: { first, openSecond },
}) => {
  const second = await openSecond();
  expect(second.id).not.toBe(first.id);
  await sees(first, second, true);
  await sees(second, first, true);

  const url = "https://acme.example/invoices";
  const answer = await first.ask(second.id, url);

  expect(answer.result).toBe("done");
  expect((await second.received()).filter(({ type }) => type === "open")).toEqual([
    { type: "open", requestId: answer.requestId, from: first.id, url, reason: "rule" },
  ]);
  expect(await copiesOf(second, url)).toBe(1);
  expect(await copiesOf(first, url)).toBe(0);
});

test("an address opens a profile that has no window, after telling it what to expect", async ({
  profiles: { first, openSecond },
}) => {
  const second = await openSecond();
  await sees(first, second, true);
  await second.closeWindows();
  await sees(first, second, false);

  const answer = await first.ask(second.id, "HTTPS://ACME.example/a page");

  const url = "https://acme.example/a%20page";
  expect(answer.result).toBe("done");
  expect((await second.received())[0]).toEqual({
    type: "welcome",
    protocol: 1,
    version: helperPackage.version,
    can: ["search"],
    name: second.name,
    others: [{ id: first.id, name: first.name, here: true }],
    shared: null,
    expect: [{ requestId: answer.requestId, from: first.id, url, reason: "rule" }],
  });
  expect(await copiesOf(second, url)).toBe(1);
});

test("a Chrome helper records the name in the browser with the mark", async ({
  otherBrowser: { chromeFolder, folder, first },
}) => {
  const record = `Layby/v1/profiles/${first.id}.json`;
  expect(existsSync(join(folder, record))).toBe(true);
  expect(JSON.parse(readFileSync(join(folder, record), "utf8"))).toEqual({
    id: first.id,
    name: first.name,
    folder: "Default",
  });
  expect(existsSync(join(chromeFolder, record))).toBe(false);
});

test("a Chrome helper reopens a closed profile in the browser with the mark", async ({
  otherBrowser: { first, openSecond },
}) => {
  const second = await openSecond();
  const isOpen = async () =>
    (await others(first))?.some(({ id, here }) => id === second.id && here) ?? false;
  await poll(isOpen).toBe(true);
  await second.closeWindows();
  await poll(isOpen).toBe(false);

  const url = "https://acme.example/closed";
  const answer = await first.ask(second.id, url);

  expect(answer.result).toBe("done");
  expect((await second.received())[0]).toMatchObject({
    type: "welcome",
    expect: [{ requestId: answer.requestId, from: first.id, url, reason: "rule" }],
  });
  expect(await copiesOf(second, url)).toBe(1);
});

test("two browsers using the same Chrome helper have separate profile lists", async ({
  otherBrowser: { first, usingChrome },
}) => {
  await usingChrome(async ({ first: chrome }) => {
    const url = "https://acme.example/other-browser";
    expect((await chrome.ask(first.id, url)).result).toBe("no-such-profile");
    expect((await first.ask(chrome.id, url)).result).toBe("no-such-profile");
    expect(await others(chrome)).toEqual([]);
    expect(await others(first)).toEqual([]);
  });
});

test("rules changed while a profile is closed are there when it opens", async ({
  profiles: { folder, first, openSecond },
}) => {
  const before: SharedCopy = { changedAt: 1, value: { rules: ["acme.example"] } };
  const after: SharedCopy = { changedAt: 2, value: { rules: ["freelance.example"] } };
  const second = await openSecond();
  await sees(first, second, true);
  await first.share(before);
  await poll(() => second.received()).toContainEqual({ type: "share", shared: before });
  await second.closeWindows();
  await sees(first, second, false);

  await first.share(after);
  const file = join(folder, "Layby", "v1", `shared-${after.changedAt}.json`);
  await poll(() => existsSync(file) && (JSON.parse(readFileSync(file, "utf8")) as unknown)).toEqual(
    after,
  );
  const reopened = await openSecond();

  expect((await reopened.received())[0]).toEqual({
    type: "welcome",
    protocol: 1,
    version: helperPackage.version,
    can: ["search"],
    name: second.name,
    others: [{ id: first.id, name: first.name, here: true }],
    shared: after,
    expect: [],
  });
});

test("an address still arrives once after the other profile's background code stops", async ({
  profiles: { first, openSecond },
}) => {
  const second = await openSecond();
  await sees(first, second, true);
  await second.stopBackground();
  await sees(first, second, false);

  const url = "https://acme.example/reports";
  const answer = await first.ask(second.id, url);

  expect(answer.result).toBe("done");
  expect((await second.received())[0]).toMatchObject({
    type: "welcome",
    expect: [{ requestId: answer.requestId, from: first.id, url, reason: "rule" }],
  });
  expect(await copiesOf(second, url)).toBe(1);
});

test("an address sent as the last window closes is there if the answer is done", async ({
  profiles: { first, openSecond },
}) => {
  const second = await openSecond();
  await sees(first, second, true);
  await second.closeWindows();

  const url = "https://acme.example/timesheet";
  const { result } = await first.ask(second.id, url);

  // Which of the two gets there first is up to Chrome. Either way the profile is known.
  expect(["done", "refused", "no-answer"]).toContain(result);
  if (result === "done") expect(await copiesOf(second, url)).toBe(1);
});

test.describe("with the helper installed for another extension", () => {
  test.use({ allowed: "abcdefghijklmnopabcdefghijklmnop" });

  test("the connection ends and nothing is saved", async ({ profiles: { folder, first } }) => {
    expect(await first.received()).toEqual([
      { type: "disconnected", why: "Access to the specified native messaging host is forbidden." },
    ]);
    expect(existsSync(join(folder, "Layby", "v1"))).toBe(false);
  });
});
