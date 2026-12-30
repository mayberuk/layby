import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { expect, test } from "vite-plus/test";
import {
  allowedExtension,
  browserFolders,
  installFor,
  programPath,
  readRegistration,
  uninstallFrom,
} from "./install";
import { version } from "../package.json";

const acme = "abcdefghijklmnopabcdefghijklmnop";
const freelance = "ponmlkjihgfedcbaponmlkjihgfedcba";
const program = "/opt/acme/bin/layby-helper";
const installIn = (folder: string, id: string, executable: string) =>
  installFor([folder], id, executable);

function temporary() {
  return mkdtempSync(join(tmpdir(), "layby-"));
}

function put(path: string, text: string) {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

const installFile = (folder: string) => join(folder, "NativeMessagingHosts", "layby.helper.json");
const startFile = (folder: string) => join(folder, "Layby", "start");
const mode = (path: string) => statSync(path).mode & 0o777;
const read = (path: string) => readFileSync(path, "utf8");

test("installing writes the start script and the install file, private to this person", () => {
  const folder = temporary();

  installIn(folder, acme, program);

  expect(read(startFile(folder))).toBe(
    `#!/bin/sh\nexec '/opt/acme/bin/layby-helper' connect-v2 '${folder}' "$@"\n`,
  );
  expect(JSON.parse(read(installFile(folder)))).toEqual({
    name: "layby.helper",
    description: expect.any(String),
    path: startFile(folder),
    type: "stdio",
    allowed_origins: [`chrome-extension://${acme}/`],
  });
  expect(mode(join(folder, "Layby"))).toBe(0o700);
  expect(mode(startFile(folder))).toBe(0o700);
  expect(mode(installFile(folder))).toBe(0o600);
  expect(readdirSync(join(folder, "Layby"))).toEqual(["start"]);
  expect(readdirSync(join(folder, "NativeMessagingHosts"))).toEqual(["layby.helper.json"]);
});

test("installing closes up a Layby folder and files that others could read", () => {
  const folder = temporary();
  for (const path of [startFile(folder), installFile(folder), `${installFile(folder)}.new`]) {
    put(path, "old");
    chmodSync(path, 0o755);
  }
  chmodSync(join(folder, "Layby"), 0o755);

  installIn(folder, acme, program);

  expect(mode(join(folder, "Layby"))).toBe(0o700);
  expect(mode(startFile(folder))).toBe(0o700);
  expect(mode(installFile(folder))).toBe(0o600);
});

test("a relative browser folder is written in full", () => {
  const folder = temporary();

  installIn(relative(process.cwd(), folder), acme, program);

  expect(JSON.parse(read(installFile(folder)))).toMatchObject({ path: startFile(folder) });
  expect(read(startFile(folder))).toContain(`connect-v2 '${folder}' "$@"`);
});

test("the start script passes connect, the folder and Chrome's arguments on unchanged", () => {
  const folder = join(temporary(), "Freelance's browser");
  const madeUp = join(folder, "Acme's program");
  put(madeUp, `#!/bin/sh\nprintf '%s\\0' "$@" > "$0.arguments"\n`);
  chmodSync(madeUp, 0o700);
  installIn(folder, acme, madeUp);

  execFileSync(startFile(folder), [`chrome-extension://${acme}/`, "it's $HOME *"]);

  expect(read(`${madeUp}.arguments`).split("\0")).toEqual([
    "connect-v2",
    folder,
    `chrome-extension://${acme}/`,
    "it's $HOME *",
    "",
  ]);
  expect(readRegistration(folder)).toEqual({
    command: "connect-v2",
    folder,
    program: madeUp,
    origin: `chrome-extension://${acme}/`,
    version,
  });
});

test("installing again allows only the new extension and keeps the saved profiles", () => {
  const folder = temporary();
  const saved = join(
    folder,
    "Layby",
    "v1",
    "profiles",
    "8f99b72f-9218-42bf-9876-cb7579adb5a9.json",
  );
  installIn(folder, acme, program);
  put(saved, "Acme");
  const replaced = join(folder, "replaced");
  linkSync(installFile(folder), replaced);

  installIn(folder, freelance, "/opt/freelance/layby-helper");

  expect(JSON.parse(read(installFile(folder)))).toMatchObject({
    allowed_origins: [`chrome-extension://${freelance}/`],
  });
  expect(read(startFile(folder))).toContain("exec '/opt/freelance/layby-helper' connect-v2");
  expect(read(saved)).toBe("Acme");
  // Renaming over the old file leaves its contents alone, where writing into it would not.
  expect(read(replaced)).toContain(acme);
});

test.each([
  ["empty", ""],
  ["a letter short", acme.slice(1)],
  ["a letter long", `${acme}a`],
  ["a letter after p", `${acme.slice(1)}q`],
  ["capitals", acme.toUpperCase()],
  ["a line break after it", `${acme}\n`],
  ["a whole origin", `chrome-extension://${acme}/`],
])("an extension id that is %s is refused and nothing is written", (_, id) => {
  const folder = temporary();

  expect(() => installIn(folder, id, program)).toThrow(
    new Error(`That isn't an extension id: ${id}`),
  );

  expect(readdirSync(folder)).toEqual([]);
});

test("a browser folder that doesn't exist is refused and not made", () => {
  const folder = join(temporary(), "chromium");

  expect(() => installIn(folder, acme, program)).toThrow(
    new Error(`No browser folder at ${folder}`),
  );

  expect(existsSync(folder)).toBe(false);
});

test("a file where the browser folder should be is refused and left alone", () => {
  const folder = join(temporary(), "chromium");
  writeFileSync(folder, "a file");

  expect(() => installIn(folder, acme, program)).toThrow(
    new Error(`No browser folder at ${folder}`),
  );

  expect(read(folder)).toBe("a file");
});

test("removing takes away what makes Chrome run the helper, keeps the rest, and says when there was nothing", () => {
  const folder = temporary();
  const other = join(folder, "NativeMessagingHosts", "com.acme.example.json");
  const rules = join(folder, "Layby", "v1", "shared-1.json");
  installIn(folder, acme, program);
  put(rules, "{}");
  put(other, "another program");

  expect(uninstallFrom(folder)).toBe(true);

  expect(readdirSync(join(folder, "Layby"))).toEqual(["v1"]);
  expect(read(rules)).toBe("{}");
  expect(readdirSync(join(folder, "NativeMessagingHosts"))).toEqual(["com.acme.example.json"]);
  expect(uninstallFrom(folder)).toBe(false);
});

test("removing keeps the empty NativeMessagingHosts folder", () => {
  const folder = temporary();
  installIn(folder, acme, program);

  uninstallFrom(folder);

  expect(readdirSync(folder)).toEqual(["NativeMessagingHosts"]);
});

test("removing clears away an install file when it is all that's left", () => {
  const folder = temporary();
  put(installFile(folder), "left over");

  expect(uninstallFrom(folder)).toBe(true);

  expect(existsSync(installFile(folder))).toBe(false);
});

test("removing clears away the Layby folder when only the start script was in it", () => {
  const folder = temporary();
  installIn(folder, acme, program);

  expect(uninstallFrom(folder)).toBe(true);

  expect(existsSync(join(folder, "Layby"))).toBe(false);
});

test("removing leaves files in a Layby folder that the helper didn't write", () => {
  const folder = temporary();
  const mine = ["Layby/start", "Layby/v1/src/work.txt"].map((path) => join(folder, path));
  for (const path of mine) put(path, "mine");

  expect(uninstallFrom(folder)).toBe(false);

  expect(mine.map(read)).toEqual(["mine", "mine"]);
});

test.each([
  ["a folder", "Layby/invoice.txt"],
  ["a file", "Layby"],
])("removing leaves %s called Layby that the helper didn't make", (_, path) => {
  const folder = temporary();
  put(join(folder, path), "kept");

  expect(uninstallFrom(folder)).toBe(false);

  expect(read(join(folder, path))).toBe("kept");
});

test("the allowed extension is read back from the install file", () => {
  const folder = temporary();

  expect(allowedExtension(folder)).toBeNull();

  installIn(folder, freelance, program);

  expect(allowedExtension(folder)).toBe(freelance);
});

const written = {
  name: "layby.helper",
  description: "Layby",
  path: "/opt/acme/start",
  type: "stdio",
  allowed_origins: [`chrome-extension://${acme}/`],
};

test.each([
  ["not JSON", "{"],
  ["not an object", "null"],
  ["for another program", JSON.stringify({ ...written, name: "com.acme.example" })],
  ["of another type", JSON.stringify({ ...written, type: "pipe" })],
  ["missing its path", JSON.stringify({ ...written, path: undefined })],
  ["carrying an extra field", JSON.stringify({ ...written, extra: true })],
  ["allowing nothing", JSON.stringify({ ...written, allowed_origins: [] })],
  [
    "allowing two extensions",
    JSON.stringify({
      ...written,
      allowed_origins: [`chrome-extension://${acme}/`, `chrome-extension://${freelance}/`],
    }),
  ],
  [
    "allowing a web page",
    JSON.stringify({ ...written, allowed_origins: ["https://acme.example/"] }),
  ],
  [
    "allowing a bad id",
    JSON.stringify({ ...written, allowed_origins: ["chrome-extension://acme/"] }),
  ],
])("an install file that is %s allows no extension", (_, text) => {
  const folder = temporary();
  put(installFile(folder), text);

  expect(allowedExtension(folder)).toBeNull();
});

test("a typed path is made full without following links", () => {
  const folder = temporary();
  const link = join(folder, "layby-helper");
  symlinkSync("/opt/acme/1.0/layby-helper", link);

  expect(programPath(link, "", "/opt/acme/real")).toBe(link);
  expect(programPath("./bin/layby-helper", "", "/opt/acme/real")).toBe(
    join(process.cwd(), "bin", "layby-helper"),
  );
});

test("a bare name is the first file of that name in the path, link and all", () => {
  const root = temporary();
  const empty = join(root, "empty");
  const folders = join(root, "folders");
  const links = join(root, "links");
  const later = join(root, "later");
  mkdirSync(empty);
  mkdirSync(join(folders, "layby-helper"), { recursive: true });
  put(join(later, "layby-helper"), "");
  mkdirSync(links);
  symlinkSync(join(later, "layby-helper"), join(links, "layby-helper"));

  const found = programPath(
    "layby-helper",
    [empty, folders, links, later].join(":"),
    "/opt/acme/real",
  );

  expect(found).toBe(join(links, "layby-helper"));
});

test("a name that isn't in the path is the file that is running", () => {
  expect(programPath("layby-helper", temporary(), "/opt/acme/real")).toBe("/opt/acme/real");
});

test.each([
  [
    "linux",
    undefined,
    [
      "/home/acme/.config/google-chrome",
      "/home/acme/.config/google-chrome-beta",
      "/home/acme/.config/chromium",
      "/home/acme/.config/net.imput.helium",
    ],
  ],
  [
    "linux",
    "",
    [
      "/home/acme/.config/google-chrome",
      "/home/acme/.config/google-chrome-beta",
      "/home/acme/.config/chromium",
      "/home/acme/.config/net.imput.helium",
    ],
  ],
  [
    "linux",
    "/data/acme",
    [
      "/data/acme/google-chrome",
      "/data/acme/google-chrome-beta",
      "/data/acme/chromium",
      "/data/acme/net.imput.helium",
    ],
  ],
  [
    "darwin",
    "/data/acme",
    [
      "/home/acme/Library/Application Support/Google/Chrome",
      "/home/acme/Library/Application Support/Google/Chrome Beta",
      "/home/acme/Library/Application Support/Chromium",
      "/home/acme/Library/Application Support/net.imput.helium",
    ],
  ],
] as const)("the browser folders on %s with configHome %j", (system, configHome, folders) => {
  expect(browserFolders(system, "/home/acme", configHome)).toEqual(folders);
});

test("Helium can use its own Linux config home", () => {
  expect(browserFolders("linux", "/home/acme", "/data/acme", "/data/helium")).toEqual([
    "/data/acme/google-chrome",
    "/data/acme/google-chrome-beta",
    "/data/acme/chromium",
    "/data/helium/net.imput.helium",
  ]);
});

test("a path entry that can't be looked into is passed over", () => {
  const root = temporary();
  const locked = join(root, "locked");
  put(join(root, "file"), "");
  put(join(root, "later", "layby-helper"), "");
  mkdirSync(locked, { mode: 0o000 });
  const path = [join(root, "file"), locked, join(root, "later")].join(":");

  expect(programPath("layby-helper", path, "/opt/acme/real")).toBe(
    join(root, "later", "layby-helper"),
  );
});

test("removing keeps other files beside the start script", () => {
  const folder = temporary();
  put(join(folder, "Layby", "docs", "invoice.txt"), "mine");
  installIn(folder, acme, program);

  expect(uninstallFrom(folder)).toBe(true);

  expect(readdirSync(join(folder, "Layby"))).toEqual(["docs"]);
});

test("a Layby folder with its own folder called start is left alone", () => {
  const folder = temporary();
  put(join(folder, "Layby", "start", "notes.txt"), "mine");

  expect(uninstallFrom(folder)).toBe(false);

  expect(read(join(folder, "Layby", "start", "notes.txt"))).toBe("mine");
});

test("removing clears away a half-written install file", () => {
  const folder = temporary();
  put(`${installFile(folder)}.new`, "half");

  expect(uninstallFrom(folder)).toBe(true);

  expect(existsSync(`${installFile(folder)}.new`)).toBe(false);
});
