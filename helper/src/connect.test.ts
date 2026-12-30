import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  watch,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { EXTENSION_ID, type Profile, type SharedCopy } from "@layby/shared/protocol";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vite-plus/test";

import { version } from "../package.json";
import { buildPrograms, start } from "./testing/programs";

const extension = "abcdefghijklmnopabcdefghijklmnop";
const origin = `chrome-extension://${extension}/`;
const acme = { id: "31968e55-85d2-4a6b-803f-94959a73bfd8", name: "Acme" };
const home = { id: "79275223-ec6b-4e3b-8e53-26080df1aea5", name: "Home" };
const freelance = { id: "b6819430-3c9d-4887-a280-b429f397bf85", name: "Freelance" };
const mark = "aecde620-c713-4217-a413-30e12e594805";
const requestId = "02d7ef94-3f2a-49ad-b31a-102785ee03f3";
const second = "a267b337-cee4-4b7b-9124-f3a6f92e2713";
const open = { type: "open", requestId, to: home.id, url: "HTTPS://ACME.example/a page" };
const expected = {
  requestId,
  from: acme.id,
  url: "https://acme.example/a%20page",
  reason: "rule",
};
const done = { type: "answer", requestId, result: "done" };
const refused = { ...done, result: "refused" };
const welcome = {
  type: "welcome",
  protocol: 1,
  version,
  can: ["search"],
  name: expect.any(String),
  others: [],
  shared: null,
  expect: [],
};
const online = (profile: Profile) => ({ ...profile, here: true });
const offline = (profile: Profile) => ({ ...profile, here: false });
const hello = (profile: Profile, shared: SharedCopy | null = null) => ({
  type: "hello",
  protocol: 1,
  profile,
  mark,
  shared,
});

let programs: ReturnType<typeof buildPrograms>;
let folder: string;
let clients: ReturnType<typeof start>[];

// Compiles two programs, which took 11 s on a slow Mac.
beforeAll(() => {
  programs = buildPrograms();
}, 60_000);
afterAll(() => {
  if (programs) rmSync(programs.folder, { recursive: true });
});
beforeEach(() => {
  folder = realpathSync(mkdtempSync(join(tmpdir(), "layby browser-")));
  clients = [];
});
afterEach(async () => {
  await Promise.all(clients.map((client) => client.stop()));
  rmSync(folder, { recursive: true });
});

function run(...args: string[]) {
  const { status, stdout, stderr } = spawnSync(programs.helper, args, {
    cwd: folder,
    encoding: "utf8",
    env: { ...process.env, HOME: folder, XDG_CONFIG_HOME: folder },
  });
  return { status, stdout, stderr };
}

test("install and uninstall report each existing browser, leaving absent ones alone", () => {
  const [chrome, chromium] =
    process.platform === "darwin"
      ? ["Library/Application Support/Google/Chrome", "Library/Application Support/Chromium"]
      : ["google-chrome", "chromium"];
  const first = join(folder, chrome!);
  const last = join(folder, chromium!);
  for (const path of [first, last]) mkdirSync(path, { recursive: true });
  expect(run("install", "--extension", extension)).toEqual({
    status: 0,
    stdout: `Installed in ${first}\nInstalled in ${last}\n`,
    stderr: "",
  });
  for (const path of [first, last]) expect(existsSync(join(path, "Layby/start"))).toBe(true);
  expect(run("uninstall")).toEqual({
    status: 0,
    stdout: `Uninstalled from ${first}\nUninstalled from ${last}\n`,
    stderr: "",
  });
  for (const path of [first, last]) expect(existsSync(join(path, "Layby"))).toBe(false);
});

test("install restores earlier browser registrations if a later one fails", () => {
  const names =
    process.platform === "darwin"
      ? ["Google/Chrome", "Google/Chrome Beta", "Chromium"]
      : ["google-chrome", "google-chrome-beta", "chromium"];
  const support =
    process.platform === "darwin" ? join(folder, "Library/Application Support") : folder;
  const [existing, fresh, blocked] = names.map((name) => join(support, name));
  for (const path of [existing!, fresh!, blocked!]) mkdirSync(path, { recursive: true });

  expect(run("install", "--extension", extension, "--browser-folder", existing!).status).toBe(0);
  const start = join(existing!, "Layby/start");
  const manifest = join(existing!, "NativeMessagingHosts/layby.helper.json");
  chmodSync(start, 0o750);
  const oldStart = readFileSync(start, "utf8");
  const oldManifest = readFileSync(manifest, "utf8");
  mkdirSync(join(blocked!, "NativeMessagingHosts/layby.helper.json"), { recursive: true });

  expect(run("install").status).toBe(1);
  expect(readFileSync(start, "utf8")).toBe(oldStart);
  expect(readFileSync(manifest, "utf8")).toBe(oldManifest);
  expect(statSync(start).mode & 0o777).toBe(0o750);
  expect(readdirSync(join(existing!, "Layby"))).toEqual(["start"]);
  expect(readdirSync(fresh!)).toEqual([]);
  expect(readdirSync(blocked!)).toEqual(["NativeMessagingHosts"]);
});

test("an explicit folder becomes absolute and the start script keeps the typed link", () => {
  const link = join(folder, "helper");
  symlinkSync(programs.helper, link);
  const result = spawnSync(
    "./helper",
    ["install", "--browser-folder", ".", "--extension", extension],
    {
      cwd: folder,
      encoding: "utf8",
    },
  );
  expect([result.status, result.stdout, result.stderr]).toEqual([
    0,
    `Installed in ${folder}\n`,
    "",
  ]);
  expect(readFileSync(join(folder, "Layby/start"), "utf8")).toBe(
    `#!/bin/sh\nexec '${link}' connect-v2 '${folder}' "$@"\n`,
  );
  expect(run("uninstall", "--browser-folder", ".")).toEqual({
    status: 0,
    stdout: `Uninstalled from ${folder}\n`,
    stderr: "",
  });
  expect(existsSync(join(folder, "NativeMessagingHosts/layby.helper.json"))).toBe(false);
});

test("installing without an id allows Layby's own", () => {
  expect(run("install", "--browser-folder", ".")).toEqual({
    status: 0,
    stdout: `Installed in ${folder}\n`,
    stderr: "",
  });
  const file = join(folder, "NativeMessagingHosts/layby.helper.json");
  expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
    allowed_origins: [`chrome-extension://${EXTENSION_ID}/`],
  });
});

const usage =
  "layby-helper install [--extension <id>] [--browser-folder <folder>]\nlayby-helper uninstall [--browser-folder <folder>]\nlayby-helper check [--browser-folder <folder>]\n";
const missing = "No supported browser found. Name its folder with --browser-folder.\n";
test.each([
  { args: ["install"], status: 1, stderr: missing },
  { args: ["install", "--extension"], status: 1, stderr: "Add --extension with Layby's id.\n" },
  { args: ["install", "--extension", extension], status: 1, stderr: missing },
  {
    args: ["install", "--extension", "bad", "--browser-folder", "."],
    status: 1,
    stderr: "That isn't an extension id: bad\n",
  },
  { args: ["uninstall", "--browser-folder", "missing"], status: 1, stderr: missing },
  { args: [], status: 2, stderr: usage },
  { args: ["uninstall"], status: 1, stderr: missing },
  { args: ["unknown"], status: 2, stderr: usage },
  { args: ["connect"], status: 2, stderr: usage },
  { args: ["connect", ".", "chrome-extension://null/"], status: 1, stderr: "" },
  { args: ["uninstall", "--extension", extension], status: 2, stderr: usage },
  { args: ["install", "--browser-folder"], status: 2, stderr: usage },
])("rejects $args", ({ args, status, stderr }) => {
  expect(run(...args)).toEqual({ status, stdout: "", stderr });
});

function launch(address = origin, browser = programs.browser) {
  const client = start(browser, folder, address);
  clients.push(client);
  return client;
}

function profile(
  who: Profile,
  directory: string | null,
  shared: SharedCopy | null = null,
  browser = programs.browser,
  laybyVersion?: string,
) {
  const client = launch(origin, browser);
  const greeting = { ...hello(who, shared), version: laybyVersion };
  if (directory) {
    const storage = join(folder, directory, "Local Extension Settings", extension);
    mkdirSync(storage, { recursive: true });
    greeting.mark = [
      "210b4e26-f7b3-4907-8406-55ff7ecb799a",
      "dece3872-293b-4dd0-98b7-a1c97f4bb650",
      "f21be694-51cb-43cc-b077-844e4375fed4",
      "10c31728-7b81-49a6-8821-e512d0d54c26",
      "7210d219-b2de-41de-b8ec-bfa7faf748e8",
    ][clients.length - 1]!;
    writeFileSync(join(storage, "000003.log"), greeting.mark);
  }
  client.send(greeting);
  return client;
}

async function pair() {
  const a = profile(acme, "Default");
  expect(await a.next()).toEqual(welcome);
  const b = profile(home, "Profile 1");
  expect(await b.next()).toEqual({ ...welcome, others: [online(acme)] });
  expect(await a.next()).toEqual({ type: "others", others: [online(home)] });
  return { a, b };
}

async function closed(browser = programs.browser) {
  const b = profile(home, "Profile 1");
  expect(await b.next()).toEqual(welcome);
  expect(await b.stop()).toBe(0);
  const a = profile(acme, "Default", null, browser);
  expect(await a.next()).toEqual({ ...welcome, others: [offline(home)] });
  return a;
}

function browserStarted() {
  return new Promise<string>((resolve, reject) => {
    const watcher = watch(folder, () => {
      const file = join(folder, "starts");
      if (!existsSync(file)) return;
      const text = readFileSync(file, "utf8");
      if (!text.endsWith("\n")) return;
      watcher.close();
      resolve(text);
    });
    watcher.on("error", reject);
  });
}

describe("connected helper", () => {
  const stateFile = () => join(folder, "Local State");
  beforeEach(() => {
    const info_cache = {
      Default: { name: acme.name },
      "Profile 1": { name: home.name },
      "Profile 2": { name: freelance.name },
    };
    writeFileSync(stateFile(), JSON.stringify({ profile: { info_cache } }));
    expect(run("install", "--extension", extension, "--browser-folder", ".")).toEqual({
      status: 0,
      stdout: `Installed in ${folder}\n`,
      stderr: "",
    });
  });

  test("check shows the registration, installed version and which profiles are live", async () => {
    const a = profile(acme, "Default");
    await a.next("welcome");
    const b = profile(home, "Profile 1");
    await b.next("welcome");
    await a.next("others");
    await b.stop();
    await a.next("others");

    const checked = run("check", "--browser-folder", ".");
    expect(checked).toEqual({
      status: 0,
      stdout: [
        folder,
        `  Installed helper ${version} at ${programs.helper}`,
        "  Acme (connected)",
        "  Home (not connected)",
        "",
      ].join("\n"),
      stderr: "",
    });
  });

  test("welcome advertises search and the helper version on protocol 1", async () => {
    const client = profile(acme, "Default");
    expect(await client.next("welcome")).toMatchObject({
      protocol: 1,
      version,
      can: ["search"],
      name: "Acme",
    });
  });

  test("install sends replaced and lets the browser connect again", async () => {
    const client = profile(acme, "Default");
    await client.next("welcome");

    expect(run("install", "--extension", extension, "--browser-folder", ".").status).toBe(0);
    expect(await client.next("replaced")).toEqual({ type: "replaced" });
    expect(await client.exited()).toBe(0);
    expect(await profile(acme, "Default").next("welcome")).toEqual(welcome);
  });

  test("an install stops a helper launched by a version 1 registration", async () => {
    const script = join(folder, "Layby/start");
    writeFileSync(script, readFileSync(script, "utf8").replace(" connect-v2 ", " connect "));
    const client = profile(acme, "Default");
    await client.next("welcome");

    expect(run("install", "--extension", extension, "--browser-folder", ".").status).toBe(0);
    expect(await client.exited()).toBe(0);
    expect(client.messages).toEqual([]);
    expect(await profile(acme, "Default").next("welcome")).toEqual(welcome);
  });

  test("search relays only to live peers and returns replies without waiting for a silent peer", async () => {
    const a = profile(acme, "Default");
    await a.next("welcome");
    const b = profile(home, "Profile 1");
    await b.next("welcome");
    await a.next("others");
    const c = profile(freelance, "Profile 2");
    await c.next("welcome");
    await a.next("others");

    const query = "Invoices";
    const tabs = [{ tab: 7, title: "Invoices", url: "https://acme.example/invoices" }];
    a.send({ type: "search", requestId, query });
    const find = await b.next("find");
    const late = await c.next("find");
    expect(find).toMatchObject({ type: "find", from: acme.id, query });
    expect(late).toMatchObject({ type: "find", from: acme.id, query });
    if (find.type !== "find" || late.type !== "find") throw new Error("No query to answer");
    b.send({ type: "found", requestId: find.requestId, tabs });
    expect(await a.next("results")).toEqual({
      type: "results",
      requestId,
      profiles: [{ ...home, tabs }],
    });
    c.send({ type: "found", requestId: late.requestId, tabs });

    await b.stop();
    await c.stop();
    a.send({ type: "search", requestId: second, query });
    expect(await a.next("results")).toEqual({ type: "results", requestId: second, profiles: [] });
    expect(a.messages.every(({ type }) => type === "others")).toBe(true);
    expect(readdirSync(join(folder, "Layby", "v1")).sort()).toEqual(["live", "profiles"]);
  });

  test("show forwards a tab key to a live peer, then returns its answer", async () => {
    const a = profile(acme, "Default");
    await a.next("welcome");
    const b = profile(home, "Profile 1");
    await b.next("welcome");
    await a.next("others");

    a.send({ type: "show", requestId, to: home.id, tab: 7 });
    expect(await b.next("show")).toEqual({ type: "show", requestId, from: acme.id, tab: 7 });
    b.send(done);
    expect(await a.next("answer")).toEqual(done);

    await b.stop();
    await a.next("others");
    a.send({ type: "show", requestId: second, to: home.id, tab: 7 });
    expect(await a.next("answer")).toEqual({
      type: "answer",
      requestId: second,
      result: "no-such-profile",
    });
    expect(existsSync(join(folder, "starts"))).toBe(false);
  });

  test("older profiles hear the newest Layby version, including after joining it", async () => {
    const a = profile(acme, "Default", null, programs.browser, "2.0.9");
    await a.next("welcome");
    const b = profile(home, "Profile 1", null, programs.browser, "2.0.10");
    await b.next("welcome");
    expect(await a.next("update")).toEqual({ type: "update", version: "2.0.10" });

    const c = profile(freelance, "Profile 2", null, programs.browser, "2.0.8");
    await c.next("welcome");
    expect(await c.next("update")).toEqual({ type: "update", version: "2.0.10" });
    expect(b.messages.filter(({ type }) => type === "update")).toEqual([]);
  });

  test("a browser folder that can't be watched still gets its welcome", async () => {
    // Searchable but not listable, so watching it is refused.
    chmodSync(folder, 0o300);
    try {
      const client = profile(acme, "Default");
      expect(await client.next()).toEqual(welcome);
      expect(await client.stop()).toBe(0);
    } finally {
      chmodSync(folder, 0o700);
    }
  });

  test("a profile is listed under the name Chrome has for it", async () => {
    const info_cache = { Default: { name: "Acme shop" }, "Profile 1": { name: "Side work" } };
    writeFileSync(join(folder, "Local State"), JSON.stringify({ profile: { info_cache } }));
    const a = profile({ ...acme, name: "Unnamed profile" }, "Default");
    expect(await a.next()).toEqual(welcome);
    const b = profile({ ...home, name: "Unnamed profile" }, "Profile 1");

    expect(await b.next()).toEqual({
      ...welcome,
      others: [online({ ...acme, name: "Acme shop" })],
    });
    expect(await a.next()).toEqual({
      type: "others",
      others: [online({ ...home, name: "Side work" })],
    });
    await b.stop();
    expect(await a.next()).toEqual({
      type: "others",
      others: [offline({ ...home, name: "Side work" })],
    });
  });

  test.each([
    ["missing", null],
    ["broken", '{"profile":'],
  ])("with Local State %s, a profile stays unnamed", async (_, localState) => {
    if (localState === null) rmSync(stateFile());
    else writeFileSync(stateFile(), localState);
    const a = profile({ ...acme, name: "Unnamed profile" }, "Default");
    expect(await a.next()).toEqual(welcome);
    profile({ ...home, name: "Unnamed profile" }, "Profile 1");

    expect(await a.next()).toEqual({
      type: "others",
      others: [online({ ...home, name: "Unnamed profile" })],
    });
  });

  test("a rename survives leaving, returning without a mark and deleting the closed folder", async () => {
    const { a, b } = await pair();
    const renamed = { ...home, name: "Studio" };
    b.send({ type: "rename", name: "Studio" });
    expect(await a.next()).toEqual({ type: "others", others: [online(renamed)] });
    await b.stop();
    expect(await a.next()).toEqual({ type: "others", others: [offline(renamed)] });
    const back = profile({ ...home, name: "Unnamed profile" }, null);
    expect(await back.next()).toEqual({ ...welcome, others: [online(acme)] });
    const checked = run("check", "--browser-folder", ".");
    expect(checked.status).toBe(0);
    expect(checked.stdout).toContain("Studio: Could not find the profile folder.");
    expect(await a.next()).toEqual({ type: "others", others: [online(renamed)] });
    await back.stop();
    expect(await a.next()).toEqual({ type: "others", others: [offline(renamed)] });
    rmSync(join(folder, "Profile 1"), { recursive: true });
    expect(await a.next()).toEqual({ type: "others", others: [] });
    a.send(open);
    expect(await a.next()).toEqual({ ...done, result: "no-such-profile" });
    expect(existsSync(join(folder, "starts"))).toBe(false);
    mkdirSync(join(folder, "Profile 1"));
    expect(await a.next()).toEqual({ type: "others", others: [offline(renamed)] });
  });

  test("a profile located in a different browser replaces its old unlocated entry", async () => {
    const helium = join(
      folder,
      process.platform === "darwin" ? "Library/Application Support" : "",
      "net.imput.helium",
    );
    const storage = join(helium, "Default", "Local Extension Settings", extension);
    mkdirSync(storage, { recursive: true });
    writeFileSync(
      join(helium, "Local State"),
      JSON.stringify({ profile: { info_cache: { Default: { name: "Studio" } } } }),
    );
    const legacy = join(folder, "Layby", "v1", "profiles");
    mkdirSync(legacy, { recursive: true });
    const stale = join(legacy, `${acme.id}.json`);
    writeFileSync(stale, JSON.stringify({ ...acme, name: "Unnamed profile", folder: null }));
    const client = launch();
    writeFileSync(join(storage, "000003.log"), mark);
    client.send(hello(acme));
    expect(await client.next()).toEqual(welcome);
    expect(existsSync(stale)).toBe(false);
    const correct = join(helium, "Layby", "v1", "profiles", `${acme.id}.json`);
    expect(JSON.parse(readFileSync(correct, "utf8"))).toEqual({
      id: acme.id,
      name: "Studio",
      folder: "Default",
    });
  });

  test("an unlocated profile cannot join the browser that supplied its helper", async () => {
    const { a } = await pair();
    const c = profile(freelance, null, { changedAt: 1, value: ["freelance.example"] });
    expect(await c.next()).toEqual(welcome);
    c.send({ ...open, to: acme.id });
    expect(await c.next()).toEqual({ ...done, result: "no-such-profile" });
    expect(a.messages).toEqual([]);
    expect(run("check", "--browser-folder", ".").stdout).toContain(
      "Freelance: Could not find the profile folder.",
    );
  });

  test("names sort first and ids break ties", async () => {
    const { a } = await pair();
    const c = profile(freelance, "Profile 2");
    expect(await c.next()).toEqual({ ...welcome, others: [online(acme), online(home)] });
    expect(await a.next()).toEqual({ type: "others", others: [online(freelance), online(home)] });
    c.send({ type: "rename", name: "Home" }, { type: "rename", name: "Home" });
    expect(await a.next()).toEqual({
      type: "others",
      others: [online(home), online({ ...freelance, name: "Home" })],
    });
    await c.stop();
    expect(await a.next()).toEqual({
      type: "others",
      others: [online(home), offline({ ...freelance, name: "Home" })],
    });
  });

  test("two open requests return only their own first answer, even in reverse order", async () => {
    const { a, b } = await pair();
    a.send(
      { ...open, reason: "card" },
      { ...open, requestId: second, url: "http://home.example", reason: "move" },
    );
    expect(await b.next()).toEqual({ type: "open", ...expected, reason: "card" });
    expect(await b.next()).toEqual({
      type: "open",
      from: acme.id,
      requestId: second,
      url: "http://home.example/",
      reason: "move",
    });
    b.send({ ...refused, requestId: second }, { ...done, requestId: second }, done, refused, {
      type: "rename",
      name: "Studio",
    });
    expect(await a.next()).toEqual({ ...refused, requestId: second });
    expect(await a.next()).toEqual(done);
    expect(await a.next()).toEqual({
      type: "others",
      others: [online({ ...home, name: "Studio" })],
    });
    expect(existsSync(join(folder, "starts"))).toBe(false);
  });

  test.each(["card", "move"])(
    "a closed profile gets the address and reason %s first in welcome on every restart until done",
    async (reason) => {
      const a = await closed();
      const started = browserStarted();
      a.send({ ...open, reason });
      expect(await started).toBe(
        JSON.stringify([
          `--user-data-dir=${folder}`,
          "--profile-directory=Profile 1",
          "https://acme.example/a%20page",
        ]) + "\n",
      );
      for (const answer of [false, true]) {
        const b = profile(home, "Profile 1");
        expect(await b.next()).toEqual({
          ...welcome,
          others: [online(acme)],
          expect: [{ ...expected, reason }],
        });
        expect(await a.next()).toEqual({ type: "others", others: [online(home)] });
        if (answer) {
          b.send(done);
          expect(await a.next()).toEqual(done);
        }
        await b.stop();
        expect(await a.next()).toEqual({ type: "others", others: [offline(home)] });
      }
      const again = profile(home, "Profile 1");
      expect(await again.next()).toEqual({ ...welcome, others: [online(acme)] });
    },
  );

  test("an open with no reason, from an older Layby, reaches the other profile as a rule", async () => {
    const { a, b } = await pair();
    a.send(open);
    expect(await b.next()).toEqual({ type: "open", ...expected });
  });

  test("welcome collects expectations and keeps other early messages in order", async () => {
    const share = { type: "share", shared: { changedAt: 3, value: ["Studio"] } };
    const early = { type: "open", ...expected, requestId: second };
    // A helper from before there was a reason sends none.
    const unreasoned = { type: "expect", requestId, from: acme.id, url: expected.url };
    const before = { [home.id]: [early, unreasoned, share] };
    const peer = spawn("bun", [
      join(import.meta.dirname, "testing/peer.ts"),
      join(folder, "Layby/v1/live"),
      acme.id,
      acme.name,
      JSON.stringify(before),
    ]);
    const exit = once(peer, "close");
    try {
      const lines = createInterface({ input: peer.stdout });
      expect(await once(lines, "line")).toEqual([JSON.stringify({ event: "met", here: [] })]);
      const b = profile(home, "Profile 1");
      expect(await b.next()).toEqual({ ...welcome, others: [online(acme)], expect: [expected] });
      expect(await b.next()).toEqual(early);
      expect(await b.next()).toEqual(share);
      const later = { type: "expect", ...expected, requestId: mark };
      peer.stdin.write(JSON.stringify({ sendTo: home.id, message: later }) + "\n");
      expect(await b.next()).toEqual(later);
    } finally {
      peer.stdin.end();
      await exit;
    }
  });

  test("an address from another helper that isn't a web page never reaches Layby", async () => {
    const script = { type: "expect", ...expected, requestId: second, url: "javascript:alert(1)" };
    const file = { type: "open", ...expected, requestId: second, url: "file:///etc/hosts" };
    const before = { [home.id]: [script, file] };
    const peer = spawn("bun", [
      join(import.meta.dirname, "testing/peer.ts"),
      join(folder, "Layby/v1/live"),
      acme.id,
      acme.name,
      JSON.stringify(before),
    ]);
    const exit = once(peer, "close");
    try {
      const lines = createInterface({ input: peer.stdout });
      expect(await once(lines, "line")).toEqual([JSON.stringify({ event: "met", here: [] })]);
      const b = profile(home, "Profile 1");
      expect(await b.next()).toEqual({ ...welcome, others: [online(acme)] });
      const good = { type: "open", ...expected };
      for (const message of [script, file, good]) {
        peer.stdin.write(JSON.stringify({ sendTo: home.id, message }) + "\n");
      }
      expect(await b.next()).toEqual(good);
    } finally {
      peer.stdin.end();
      await exit;
    }
  });

  test("an answer for a departed asker can't settle its replacement's request", async () => {
    const { a, b } = await pair();
    a.send(open);
    expect(await b.next()).toEqual({ type: "open", ...expected });
    await a.stop();
    expect(await b.next()).toEqual({ type: "others", others: [offline(acme)] });
    const again = profile(acme, "Default");
    expect(await again.next()).toEqual({ ...welcome, others: [online(home)] });
    expect(await b.next()).toEqual({ type: "others", others: [online(acme)] });
    const c = profile(freelance, "Profile 2");
    expect(await c.next()).toEqual({ ...welcome, others: [online(acme), online(home)] });
    expect(await again.next()).toEqual({
      type: "others",
      others: [online(freelance), online(home)],
    });
    again.send({ ...open, to: freelance.id });
    expect(await c.next()).toEqual({ type: "open", ...expected });
    b.send(done, { type: "rename", name: "Studio" });
    expect(await again.next()).toEqual({
      type: "others",
      others: [online(freelance), online({ ...home, name: "Studio" })],
    });
    c.send(refused);
    expect(await again.next()).toEqual(refused);
  });

  test("losing one connection leaves a request with the still-connected profile", async () => {
    const { a, b } = await pair();
    const replacement = profile(home, null);
    expect(await replacement.next()).toEqual({ ...welcome, others: [online(acme)] });
    replacement.send({ type: "rename", name: "Studio" });
    expect(await a.next()).toEqual({
      type: "others",
      others: [online({ ...home, name: "Studio" })],
    });
    a.send(open);
    expect(await replacement.next()).toEqual({ type: "open", ...expected });
    await b.stop();
    replacement.send(done);
    expect(await a.next()).toEqual(done);
  });

  test("losing an open profile answers no-answer", async () => {
    const { a, b } = await pair();
    a.send(open);
    expect(await b.next()).toEqual({ type: "open", ...expected });
    await b.stop();
    expect(await a.next("answer")).toEqual({ ...done, result: "no-answer" });
    expect(await a.next()).toEqual({ type: "others", others: [offline(home)] });
  });

  test.each(["ftp://acme.example", "javascript:alert(1)", "file:///acme", "invalid"])(
    "refuses %s before starting a browser",
    async (url) => {
      const a = await closed();
      a.send({ ...open, url });
      expect(await a.next()).toEqual(refused);
      expect(existsSync(join(folder, "starts"))).toBe(false);
    },
  );

  test.each([acme, freelance])("can't open in $name when it is self or unknown", async ({ id }) => {
    const a = await closed();
    a.send({ ...open, to: id });
    expect(await a.next()).toEqual({ ...done, result: "no-such-profile" });
    expect(existsSync(join(folder, "starts"))).toBe(false);
  });

  test("a refused address never reaches a connected profile", async () => {
    const { a, b } = await pair();
    a.send({ ...open, url: "file:///acme" }, { type: "rename", name: "Studio" });
    expect(await b.next()).toEqual({
      type: "others",
      others: [online({ ...acme, name: "Studio" })],
    });
    expect(await a.next()).toEqual(refused);
  });

  test("a browser that exits unsuccessfully gives cannot-start and leaves no expectation", async () => {
    const a = await closed();
    writeFileSync(join(folder, "fail"), "");
    a.send(open);
    expect(await a.next()).toEqual({ ...done, result: "cannot-start" });
    expect(readFileSync(join(folder, "starts"), "utf8")).toBe(
      JSON.stringify([`--user-data-dir=${folder}`, "--profile-directory=Profile 1", expected.url]) +
        "\n",
    );
    const b = profile(home, "Profile 1");
    expect(await b.next()).toEqual({ ...welcome, others: [online(acme)] });
  });

  test.runIf(process.platform === "linux")(
    "a missing parent executable gives cannot-start",
    async () => {
      const browser = join(folder, "vanishing-browser");
      linkSync(programs.browser, browser);
      const a = await closed(browser);
      a.send(open);
      expect(await a.next()).toEqual({ ...done, result: "cannot-start" });
      expect(existsSync(join(folder, "starts"))).toBe(false);
    },
  );

  test("a newer share wins, an older one gets it back and a later lone profile gets it too", async () => {
    const { a, b } = await pair();
    const newer = { type: "share", shared: { changedAt: 8, value: ["Studio"] } };
    const older = { type: "share", shared: { changedAt: 7, value: ["Work"] } };
    a.send(newer);
    expect(await b.next()).toEqual(newer);
    b.send(older, { ...open, to: home.id });
    expect(await b.next()).toEqual(newer);
    expect(await b.next()).toEqual({ ...done, result: "no-such-profile" });
    await a.stop();
    await b.stop();
    const c = profile(freelance, "Profile 2", older.shared);
    expect(await c.next()).toEqual({
      ...welcome,
      others: [offline(acme), offline(home)],
      shared: newer.shared,
    });
  });

  test("the newest hello is saved even when alone and identical rules are not echoed", async () => {
    const shared = { changedAt: 7, value: ["Home"] };
    const a = profile(acme, "Default", shared);
    expect(await a.next()).toEqual(welcome);
    await a.stop();
    const b = profile(home, "Profile 1");
    expect(await b.next()).toEqual({ ...welcome, others: [offline(acme)], shared });
    b.send({ type: "share", shared }, { ...open, to: home.id });
    expect(await b.next()).toEqual({ ...done, result: "no-such-profile" });
    await b.stop();
    const again = profile(home, "Profile 1", shared);
    expect(await again.next()).toEqual({ ...welcome, others: [offline(acme)] });
  });

  test("a peer hello brings newer rules and a two megabyte change arrives whole", async () => {
    const a = profile(acme, "Default");
    expect(await a.next()).toEqual(welcome);
    const shared = { changedAt: 1, value: "Studio" };
    const b = profile(home, "Profile 1", shared);
    expect(await b.next()).toEqual({ ...welcome, others: [online(acme)] });
    expect(await a.next("share")).toEqual({ type: "share", shared });
    const large = { type: "share", shared: { changedAt: 2, value: "é".repeat(1_000_000) } };
    a.send(large);
    expect(await b.next()).toEqual(large);
  });

  test("a change made without the new choices reaches both profiles with them", async () => {
    const before = { changedAt: 1, value: { closesUnused: false } };
    const a = profile(home, "Profile 1", before);
    expect(await a.next()).toEqual(welcome);
    const b = profile(acme, "Default");
    expect(await b.next()).toEqual({ ...welcome, shared: before, others: [online(home)] });

    b.send({ type: "share", shared: { changedAt: 2, value: { dormantAfter: 5 } } });

    const kept = { changedAt: 2, value: { dormantAfter: 5, closesUnused: false } };
    expect(await a.next("share")).toEqual({ type: "share", shared: kept });
    expect(await b.next("share")).toEqual({ type: "share", shared: kept });
  });

  test("protocol 2 gets only wrong-version, even after another hello", async () => {
    const a = launch();
    a.send({ ...hello(acme), protocol: 2 }, hello(acme), open);
    expect(await a.next()).toEqual({ type: "wrong-version", protocol: 1 });
    expect(await a.stop()).toBe(0);
    expect(a.messages).toEqual([]);
    expect(existsSync(join(folder, "Layby/v1"))).toBe(false);
  });

  test("only the first hello counts and an unknown message leaves the next one intact", async () => {
    const a = launch();
    a.send(open, hello(acme), hello(home), { type: "unknown", url: open.url }, open);
    expect(await a.next()).toEqual(welcome);
    expect(await a.next()).toEqual({ ...done, result: "no-such-profile" });
    await a.stop();
    expect(readdirSync(join(folder, "Layby/v1/profiles"))).toEqual([`${acme.id}.json`]);
    expect(a.stderr).toContain("ignored");
    expect(a.stderr).not.toContain(open.url);
    expect(a.messages).toEqual([]);
  });

  test.each([
    "chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb/",
    origin + "extra",
    origin.slice(0, -1),
    `https://${extension}/`,
  ])("rejects %s without any output", async (address) => {
    const a = launch(address);
    a.send(hello(acme));
    expect(await a.silentExit()).toBe(1);
    expect(existsSync(join(folder, "Layby/v1"))).toBe(false);
  });

  test.each([
    { reason: "end of input", signal: undefined },
    { reason: "SIGTERM", signal: "SIGTERM" },
    { reason: "SIGINT", signal: "SIGINT" },
  ] as const)("cleans up the socket on $reason", async ({ signal }) => {
    const a = profile(acme, "Default");
    expect(await a.next()).toEqual(welcome);
    const live = join(folder, "Layby/v1/live");
    expect(readdirSync(live)).toEqual([expect.stringMatching(/^[0-9a-f]{8}\.sock$/)]);
    expect(await a.stop(signal)).toBe(0);
    expect(readdirSync(live)).toEqual([]);
  });
});
