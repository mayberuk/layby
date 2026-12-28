import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { findProfileFolder } from "./profile-folder";

const layby = "abcdefghijklmnopabcdefghijklmnop";
const other = "ponmlkjihgfedcbaponmlkjihgfedcba";
const mark = "3f2b8c1a-9d4e-4a7b-8c21-5e6f7a8b9c0d";
const oldMark = "7a1c9e42-2b6d-4f18-9a53-1d8e4c7b2a90";

function settings(browser: string, profile: string, extension = layby) {
  const folder = join(browser, profile, "Local Extension Settings", extension);
  mkdirSync(folder, { recursive: true });
  return folder;
}

// Storage logs are binary, with the value between other bytes.
const stored = (value: string) =>
  Buffer.concat([
    Buffer.from([0, 255, 1, 128]),
    Buffer.from(`helper.mark"${value}"`),
    Buffer.from([0, 254]),
  ]);

function threeProfiles(marked: string) {
  const browser = mkdtempSync(join(tmpdir(), "layby-"));
  writeFileSync(join(browser, "Local State"), "{}");
  for (const profile of ["Default", "Profile 1", "Profile 2"]) {
    const value = profile === marked ? mark : oldMark;
    writeFileSync(join(settings(browser, profile), "000003.log"), stored(value));
  }
  return browser;
}

test.each(["Default", "Profile 1", "Profile 2"])("the mark saved in %s names it", (profile) => {
  expect(findProfileFolder(threeProfiles(profile), layby, mark)).toBe(profile);
});

test("no profile holding the mark gives null", () => {
  expect(findProfileFolder(threeProfiles("none"), layby, mark)).toBeNull();
});

test("a browser folder that isn't there gives null", () => {
  const browser = join(threeProfiles("Default"), "missing");

  expect(findProfileFolder(browser, layby, mark)).toBeNull();
});

test("the mark under another extension's id is not looked at", () => {
  const browser = threeProfiles("none");
  writeFileSync(join(settings(browser, "Profile 1", other), "000003.log"), stored(mark));

  expect(findProfileFolder(browser, layby, mark)).toBeNull();
});

test("only log files are read", () => {
  const browser = threeProfiles("none");
  writeFileSync(join(settings(browser, "Profile 1"), "000005.ldb"), stored(mark));
  writeFileSync(join(settings(browser, "Profile 2"), "LOG"), stored(mark));

  expect(findProfileFolder(browser, layby, mark)).toBeNull();
});

test("a log that can't be read or has vanished is skipped", () => {
  const browser = threeProfiles("none");
  const folder = settings(browser, "Profile 1");
  mkdirSync(join(folder, "000001.log"));
  symlinkSync(join(folder, "gone"), join(folder, "000002.log"));
  writeFileSync(join(folder, "000004.log"), stored(mark));

  expect(findProfileFolder(browser, layby, mark)).toBe("Profile 1");
});

test.each([
  ["too short", layby.slice(1)],
  ["too long", `${layby}a`],
  ["a letter after p", `q${layby.slice(1)}`],
  ["capitals", layby.toUpperCase()],
  ["a path", `../${layby}`],
])("an extension id that is %s is refused", (_, id) => {
  const browser = mkdtempSync(join(tmpdir(), "layby-"));
  writeFileSync(join(settings(browser, "Default", id), "000003.log"), stored(mark));

  expect(findProfileFolder(browser, id, mark)).toBeNull();
});

test("a mark split between two log blocks is found", () => {
  const browser = threeProfiles("none");
  // LevelDB writes 32 KiB blocks, and a value that runs on gets a 7-byte header in the next one.
  const [start, rest] = [mark.slice(0, 10), mark.slice(10)];
  const log = Buffer.concat([
    Buffer.alloc(32768 - start.length, 1),
    Buffer.from(start),
    Buffer.alloc(7, 2),
    Buffer.from(rest),
  ]);
  writeFileSync(join(settings(browser, "Profile 1"), "000004.log"), log);

  expect(findProfileFolder(browser, layby, mark)).toBe("Profile 1");
});
