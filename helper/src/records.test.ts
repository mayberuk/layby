import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isNewer } from "@layby/shared/protocol";
import { expect, test, vi } from "vite-plus/test";
import { openRecords } from "./records";

vi.mock("@layby/shared/protocol", async (original) => {
  const protocol = await original<typeof import("@layby/shared/protocol")>();
  return { ...protocol, isNewer: vi.fn(protocol.isNewer) };
});

const work = "3f2b8c1a-9d4e-4a7b-8c21-5e6f7a8b9c0d";
const home = "7a1c9e42-2b6d-4f18-9a53-1d8e4c7b2a90";
const side = "c4d7e8f1-6a2b-4c93-b0d5-8f1a2b3c4d5e";

function browser() {
  return mkdtempSync(join(tmpdir(), "layby-"));
}

const v1 = (folder: string) => join(folder, "Layby", "v1");
const record = (folder: string, id: string) => join(v1(folder), "profiles", `${id}.json`);
const mode = (path: string) => statSync(path).mode & 0o777;
const byName = (folder: string) =>
  openRecords(folder)
    .profiles()
    .sort((a, b) => a.name.localeCompare(b.name));

test("a saved profile is read back by another helper", () => {
  const folder = browser();

  openRecords(folder).save({ id: work, name: "Acme", folder: "Profile 1" });

  expect(byName(folder)).toEqual([{ id: work, name: "Acme", folder: "Profile 1" }]);
  expect(JSON.parse(readFileSync(record(folder, work), "utf8"))).toEqual({
    id: work,
    name: "Acme",
    folder: "Profile 1",
  });
});

test("saving with no folder keeps the folder saved before", () => {
  const folder = browser();
  const records = openRecords(folder);
  records.save({ id: work, name: "Acme", folder: "Profile 1" });

  records.save({ id: work, name: "Acme Ltd", folder: null });

  expect(byName(folder)).toEqual([{ id: work, name: "Acme Ltd", folder: "Profile 1" }]);
});

test("profiles whose folders were never found don't replace each other", () => {
  const folder = browser();
  const records = openRecords(folder);

  records.save({ id: work, name: "Acme", folder: null });
  records.save({ id: home, name: "Home", folder: null });

  expect(byName(folder)).toEqual([
    { id: work, name: "Acme", folder: null },
    { id: home, name: "Home", folder: null },
  ]);
});

test("a new profile in a folder deletes the record that had that folder", () => {
  const folder = browser();
  const records = openRecords(folder);
  records.save({ id: work, name: "Acme", folder: "Profile 1" });
  records.save({ id: side, name: "Side", folder: "Profile 2" });

  records.save({ id: home, name: "Home", folder: "Profile 1" });

  expect(byName(folder)).toEqual([
    { id: home, name: "Home", folder: "Profile 1" },
    { id: side, name: "Side", folder: "Profile 2" },
  ]);
  expect(readdirSync(join(v1(folder), "profiles")).sort()).toEqual(
    [`${home}.json`, `${side}.json`].sort(),
  );
});

test.each(["", ".", "..", "Profile 1/..", "/etc"])("the folder %j is refused", (bad) => {
  const folder = browser();
  const records = openRecords(folder);
  records.save({ id: work, name: "Acme", folder: "Profile 1" });

  expect(() => records.save({ id: work, name: "Changed", folder: bad })).toThrow();

  expect(byName(folder)).toEqual([{ id: work, name: "Acme", folder: "Profile 1" }]);
});

test("an id that isn't a UUID never becomes a file name", () => {
  const folder = browser();

  expect(() => openRecords(folder).save({ id: "../shared", name: "Acme", folder: null })).toThrow();

  expect(readdirSync(v1(folder))).toEqual(["profiles"]);
});

test("a record that can't be trusted is left out", () => {
  const folder = browser();
  openRecords(folder).save({ id: work, name: "Acme", folder: "Profile 1" });
  writeFileSync(record(folder, home), "{ broken");
  writeFileSync(record(folder, side), JSON.stringify({ id: work, name: "Copy", folder: null }));
  const outside = "0b9e6c3d-5f41-4d2a-a7c8-3e9b1f6d4a27";
  writeFileSync(
    record(folder, outside),
    JSON.stringify({ id: outside, name: "Out", folder: ".." }),
  );
  mkdirSync(record(folder, "e5a1b7c9-8d36-42f0-9b14-6c2d8a0f3e51"));

  expect(byName(folder)).toEqual([{ id: work, name: "Acme", folder: "Profile 1" }]);
});

test("a file is replaced whole, never rewritten where a reader has it open", () => {
  const folder = browser();
  const records = openRecords(folder);
  records.save({ id: work, name: "Acme", folder: "Profile 1" });
  const earlier = join(folder, "earlier");
  linkSync(record(folder, work), earlier);

  records.save({ id: work, name: "Acme Ltd", folder: "Profile 1" });

  expect(JSON.parse(readFileSync(earlier, "utf8"))).toMatchObject({ name: "Acme" });
  expect(readdirSync(join(v1(folder), "profiles"))).toEqual([`${work}.json`]);
});

test("the folders and files are private to this person", () => {
  const folder = browser();
  mkdirSync(v1(folder), { recursive: true });
  chmodSync(join(folder, "Layby"), 0o755);
  chmodSync(v1(folder), 0o755);
  const records = openRecords(folder);

  records.save({ id: work, name: "Acme", folder: null });
  records.saveShared({ changedAt: 1, value: [] });

  expect(mode(join(folder, "Layby"))).toBe(0o700);
  expect(mode(v1(folder))).toBe(0o700);
  expect(mode(join(v1(folder), "profiles"))).toBe(0o700);
  expect(mode(record(folder, work))).toBe(0o600);
  expect(mode(join(v1(folder), "shared-1.json"))).toBe(0o600);
});

test("only a newer shared value replaces the one on disk", () => {
  const folder = browser();
  const records = openRecords(folder);
  expect(records.shared()).toBeNull();

  records.saveShared({ changedAt: 200, value: ["acme.example"] });
  records.saveShared({ changedAt: 100, value: ["old.example"] });

  expect(openRecords(folder).shared()).toEqual({ changedAt: 200, value: ["acme.example"] });

  records.saveShared({ changedAt: 300, value: ["new.example"] });

  expect(openRecords(folder).shared()).toEqual({ changedAt: 300, value: ["new.example"] });
});

test("an older value saved by a helper that looked too early doesn't replace a newer one", () => {
  const folder = browser();
  openRecords(folder).saveShared({ changedAt: 200, value: ["acme.example"] });

  // Another helper compared before the newer value was written. The first call reads, the second compares.
  vi.mocked(isNewer).mockReturnValueOnce(true).mockReturnValueOnce(true);
  openRecords(folder).saveShared({ changedAt: 100, value: ["old.example"] });

  expect(openRecords(folder).shared()).toEqual({ changedAt: 200, value: ["acme.example"] });
});

test("a newer value removes the files of older ones", () => {
  const folder = browser();
  const records = openRecords(folder);

  records.saveShared({ changedAt: 1, value: "Acme" });
  records.saveShared({ changedAt: 2, value: "Freelance" });

  expect(readdirSync(v1(folder)).filter((file) => file.startsWith("shared-"))).toEqual([
    "shared-2.json",
  ]);
});

test("a broken shared file counts as none, and is replaced", () => {
  const folder = browser();
  const records = openRecords(folder);
  writeFileSync(join(v1(folder), "shared-1.json"), "{ broken");

  expect(records.shared()).toBeNull();
  records.saveShared({ changedAt: 1, value: "Freelance" });

  expect(records.shared()).toEqual({ changedAt: 1, value: "Freelance" });
});
