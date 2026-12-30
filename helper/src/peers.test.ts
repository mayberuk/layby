import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  linkSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { connect, createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import type { Profile } from "@layby/shared/protocol";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { createReader, frame } from "./frames";
import { meet, type PeerMessage } from "./peers";
import type { Command, Line } from "./testing/peer";

// Only ends a hang. No test expects anything to be quick.
vi.setConfig({ testTimeout: 60_000 });

const beforeRename = vi.hoisted(() => ({ run: () => {} }));
vi.mock("node:fs", async (importOriginal) => {
  const fs = await importOriginal<typeof import("node:fs")>();
  return {
    ...fs,
    renameSync(from: string, to: string) {
      beforeRename.run();
      fs.renameSync(from, to);
    },
  };
});

const PROGRAM = fileURLToPath(new URL("testing/peer.ts", import.meta.url));

const acme = { id: "3f6c1a9e-5b2d-4c7a-9e41-8a2f0d6b7c13", name: "Acme" };
const freelance = { id: "b81d4e27-0c95-4f3a-a6d2-71e9c5b08f44", name: "Freelance" };
const home = { id: "5ad2c0f7-91be-4e38-8b16-d4730f9ea265", name: "Home" };
const school = { id: "e07b3c84-6f1d-4a92-b5c8-29d61fa7043e", name: "School" };
const url = "https://acme.example/plan";
const share = { type: "share", shared: { changedAt: 5, value: { rules: ["Acme"] } } } as const;
const expectLink = {
  type: "expect",
  requestId: "9a4e7c31-2f68-4d15-bc09-5e83a1d70b62",
  from: acme.id,
  url,
} as const;
const answer = { type: "answer", requestId: expectLink.requestId, result: "done" } as const;

const helloFrom = (profile: Profile) => ({ type: "hello", profile, shared: null }) as const;
const byName = (profiles: Profile[]) =>
  profiles.toSorted((one, other) => one.name.localeCompare(other.name));

let folder: string;
let cleanUp: (() => void)[];

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), "layby-"));
  const made = folder;
  cleanUp = [() => rmSync(made, { recursive: true, force: true })];
});

afterEach(() => {
  for (const undo of cleanUp.toReversed()) undo();
});

const socketFiles = () => readdirSync(folder).filter((file) => file.endsWith(".sock"));

function startPeer(profile: Profile, before: Record<string, PeerMessage[]> = {}) {
  const child = spawn("bun", [PROGRAM, folder, profile.id, profile.name, JSON.stringify(before)]);
  cleanUp.push(() => child.kill("SIGKILL"));
  const lines: Line[] = [];
  let errors = "";
  let ended = false;
  let recheck = () => {};
  const exit = once(child, "close").then(([code]) => {
    ended = true;
    recheck();
    return code as number | null;
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    lines.push(JSON.parse(line) as Line);
    recheck();
  });
  child.stderr.on("data", (chunk) => {
    errors += String(chunk);
    recheck();
  });

  function until(holds: () => boolean): Promise<void> {
    return new Promise((resolve, reject) => {
      recheck = () => {
        if (holds()) resolve();
        else if (ended) reject(new Error(`the helper ended early: ${errors}`));
      };
      recheck();
    });
  }

  const lists = () => lines.flatMap((line) => ("here" in line && line.here ? [line.here] : []));
  const messages = () =>
    lines.flatMap((line) => (line.event === "message" ? [[line.from, line.message] as const] : []));

  // Two helpers that start together may have two connections, and then each says hello twice.
  const messagesFrom = (profile: Profile) =>
    messages().flatMap(([from, message]) => (from === profile.id ? [message] : []));

  return {
    lines,
    lists,
    messages,
    errors: () => errors,
    exit,
    met: () => until(() => lines.some((line) => line.event === "met")),
    untilHere: (wanted: Profile[]) =>
      until(() => {
        const latest = lists().at(-1);
        return !!latest && JSON.stringify(byName(latest)) === JSON.stringify(byName(wanted));
      }),
    received: (count: number, from: Profile) => until(() => messagesFrom(from).length >= count),
    messagesFrom,
    logged: (text: string) => until(() => errors.includes(text)),
    async send(sendTo: string, message: PeerMessage): Promise<boolean> {
      const sent = () => lines.flatMap((line) => (line.event === "sent" ? [line.result] : []));
      const already = sent().length;
      child.stdin.write(`${JSON.stringify({ sendTo, message } satisfies Command)}\n`);
      await until(() => sent().length > already);
      return sent()[already]!;
    },
    tellAll(message: PeerMessage) {
      child.stdin.write(`${JSON.stringify({ tellAll: message } satisfies Command)}\n`);
    },
    end() {
      child.stdin.end();
      return exit;
    },
    kill() {
      child.kill("SIGKILL");
      return exit;
    },
  };
}

async function startAlone(profile: Profile) {
  const already = socketFiles();
  const peer = startPeer(profile);
  await peer.met();
  const [file] = socketFiles().filter((each) => !already.includes(each));
  return { peer, file: file! };
}

/** A program that isn't a well-behaved helper: it sends only what a test tells it to. */
async function connectRaw(file: string): Promise<Socket> {
  const socket = connect({ path: join(folder, file) });
  cleanUp.push(() => socket.destroy());
  await once(socket, "connect");
  return socket;
}

async function listenRaw(file: string, onConnection: (socket: Socket) => void): Promise<Server> {
  const server = createServer((socket) => {
    socket.on("error", () => {});
    cleanUp.push(() => socket.destroy());
    onConnection(socket);
  });
  cleanUp.push(() => server.close());
  server.listen({ path: join(folder, file) });
  await once(server, "listening");
  return server;
}

function firstMessage(socket: Socket): Promise<unknown> {
  return new Promise((resolve, reject) => {
    socket.on("data", createReader(resolve, reject));
  });
}

test("four helpers started together each list the other three", async () => {
  const everyone = [acme, freelance, home, school];
  const peers = everyone.map((profile) => startPeer(profile));

  await Promise.all(
    peers.map((peer, index) => peer.untilHere(everyone.filter((_, other) => other !== index))),
  );
  expect(socketFiles()).toHaveLength(4);
});

test("a helper can be found under its final name before it looks for others, and says hello first", async () => {
  let filesWhenFound: string[] = [];
  const hello = new Promise<unknown>((resolve, reject) => {
    void listenRaw("0a1b2c3d.sock", (socket) => {
      filesWhenFound = readdirSync(folder);
      firstMessage(socket).then(resolve, reject);
    }).then(() => startPeer(acme), reject);
  });

  expect(await hello).toEqual(helloFrom(acme));
  expect(filesWhenFound).toHaveLength(2);
  expect(filesWhenFound).toEqual([
    expect.stringMatching(/^[0-9a-f]{8}\.sock$/),
    expect.stringMatching(/^[0-9a-f]{8}\.sock$/),
  ]);
});

test("a helper finds one that got its final name just before it did", async () => {
  const startedIn = process.cwd();
  cleanUp.push(() => process.chdir(startedIn));
  await listenRaw("0a1b2c3d.new", (socket) => {
    socket.write(frame(helloFrom(freelance)));
    socket.write(frame({ type: "greeted" }));
  });
  const rename = vi.fn(() => {
    linkSync(join(folder, "0a1b2c3d.new"), join(folder, "0a1b2c3d.sock"));
  });
  beforeRename.run = rename;
  cleanUp.push(() => (beforeRename.run = () => {}));

  const peers = await meet({
    folder,
    hello: () => helloFrom(acme),
    beforeGreeted: () => [],
    onMessage: () => {},
    onChange: () => {},
  });
  cleanUp.push(() => peers.stop());

  expect(rename).toHaveBeenCalledOnce();
  expect(peers.here()).toEqual([freelance]);
});

test("a killed helper leaves the others' lists, and the next one removes its file", async () => {
  const first = await startAlone(acme);
  const killed = await startAlone(freelance);
  await first.peer.untilHere([freelance]);

  await killed.peer.kill();
  await first.peer.untilHere([]);
  expect(socketFiles()).toContain(killed.file);

  const next = await startAlone(home);
  expect(next.peer.lists()).toEqual([[acme]]);
  expect(socketFiles().toSorted()).toEqual([first.file, next.file].toSorted());
});

test("a helper that ends normally leaves no file, and the others are told", async () => {
  const { peer: stays, file } = await startAlone(acme);
  const { peer: ends } = await startAlone(freelance);
  await stays.untilHere([freelance]);

  expect(await ends.end()).toBe(0);

  expect(readdirSync(folder)).toEqual([file]);
  await stays.untilHere([]);
});

test("a newcomer has everything meant for it before meet resolves", async () => {
  const before = { [freelance.id]: [share, expectLink], [school.id]: [answer] };
  const first = startPeer(acme, before);
  await first.met();
  const second = startPeer(home, { [freelance.id]: [answer] });
  await second.met();

  const newcomer = startPeer(freelance);
  await newcomer.met();

  const beforeMet = newcomer.lines.slice(
    0,
    newcomer.lines.findIndex((line) => line.event === "met"),
  );
  const sentBy = (profile: Profile) =>
    beforeMet.flatMap((line) =>
      line.event === "message" && line.from === profile.id ? [line.message] : [],
    );
  expect(sentBy(acme)).toEqual([helloFrom(acme), share, expectLink]);
  expect(sentBy(home)).toEqual([helloFrom(home), answer]);
  expect(byName(newcomer.lists()[0]!)).toEqual([acme, home]);
});

test("helpers meet in a private folder whose path is over 150 characters", async () => {
  folder = join(folder, "a".repeat(100), "b".repeat(100));
  const first = startPeer(acme);
  await first.met();
  const second = startPeer(freelance);

  await Promise.all([first.untilHere([freelance]), second.untilHere([acme])]);
  expect(statSync(folder).mode & 0o777).toBe(0o700);
});

test.each([{ closes: "older" }, { closes: "newer" }] as const)(
  "two helpers of one profile are listed once, and closing the $closes keeps it listed",
  async ({ closes }) => {
    const renamed = { ...acme, name: "Acme Ltd" };
    const third = startPeer(freelance);
    await third.met();
    const older = startPeer(acme);
    await third.untilHere([acme]);
    const newer = startPeer(renamed);
    await third.untilHere([renamed]);

    expect(await third.send(acme.id, answer)).toBe(true);
    await newer.received(2, freelance);
    await older.received(1, freelance);
    expect(newer.messagesFrom(freelance)).toEqual([helloFrom(freelance), answer]);
    expect(older.messagesFrom(freelance)).toEqual([helloFrom(freelance)]);

    expect(await older.send(acme.id, answer)).toBe(false);
    expect(await newer.send(acme.id, answer)).toBe(false);

    const [ends, stays] = closes === "older" ? [older, newer] : [newer, older];
    await ends.end();
    const last = startPeer(home);
    await third.untilHere([renamed, home]);
    expect(third.lists().slice(1)).toEqual([[acme], [renamed], [renamed, home]]);

    expect(await third.send(acme.id, share)).toBe(true);
    await stays.received(closes === "older" ? 3 : 2, freelance);
    expect(stays.messagesFrom(freelance).at(-1)).toEqual(share);
    await stays.untilHere([freelance, home]);
    const listed = [...older.lists(), ...newer.lists()].flat();
    expect(listed.filter(({ id }) => id === acme.id)).toEqual([]);

    await stays.end();
    await third.untilHere([home]);
    await last.end();
  },
);

test("a message reaches the profile it is for, and nobody else", async () => {
  const sender = startPeer(acme);
  await sender.met();
  const receiver = startPeer(freelance);
  const bystander = startPeer(home);
  await sender.untilHere([freelance, home]);

  expect(await sender.send(freelance.id, answer)).toBe(true);
  expect(await sender.send(school.id, answer)).toBe(false);
  expect(await sender.send(acme.id, answer)).toBe(false);
  sender.tellAll(share);

  await receiver.received(3, acme);
  await bystander.received(2, acme);
  expect(receiver.messagesFrom(acme)).toEqual([helloFrom(acme), answer, share]);
  expect(bystander.messagesFrom(acme)).toEqual([helloFrom(acme), share]);
});

test("a rename changes the list once, however often it is told", async () => {
  const renames = startPeer(acme);
  await renames.met();
  const { peer: watches } = await startAlone(freelance);
  await renames.untilHere([freelance]);

  const rename = { type: "rename", name: "Acme Ltd" } as const;
  renames.tellAll(rename);
  renames.tellAll(rename);
  renames.tellAll(share);
  await watches.received(4, acme);

  expect(watches.messages()).toEqual([
    [acme.id, helloFrom(acme)],
    [acme.id, rename],
    [acme.id, rename],
    [acme.id, share],
  ]);
  expect(watches.lists()).toEqual([[acme], [{ ...acme, name: "Acme Ltd" }]]);
});

test("news told to everyone reaches a helper that hasn't said hello yet", async () => {
  const { peer, file } = await startAlone(acme);
  const socket = await connectRaw(file);
  const got: unknown[] = [];
  const gotTwo = new Promise<void>((resolve, reject) => {
    const read = createReader((raw) => {
      if (got.push(raw) === 1) peer.tellAll(share);
      else resolve();
    }, reject);
    socket.on("data", read);
  });

  await gotTwo;
  expect(got).toEqual([helloFrom(acme), share]);
  expect(peer.lists()).toEqual([[]]);
});

test("an unknown or misplaced message is ignored, and the next one still arrives", async () => {
  const { peer, file } = await startAlone(acme);
  const socket = await connectRaw(file);

  socket.write(frame(share));
  socket.write(frame(helloFrom(freelance)));
  socket.write(frame({ type: "future", url }));
  socket.write(frame({ type: "open", url }));
  socket.write(frame(null));
  socket.write(frame(answer));
  await peer.received(2, freelance);

  expect(peer.messages()).toEqual([
    [freelance.id, helloFrom(freelance)],
    [freelance.id, answer],
  ]);
  expect(peer.lists().at(-1)).toEqual([freelance]);
  await peer.logged("future");
  await peer.logged("open");
  expect(peer.errors()).not.toContain("acme.example");
});

test("a helper that never says hello isn't listed, and doesn't stop others from meeting", async () => {
  const { peer: first, file } = await startAlone(acme);
  await connectRaw(file);
  await listenRaw("0a1b2c3d.sock", () => {});

  const second = startPeer(freelance);
  await second.met();

  expect(second.lists()).toEqual([[acme]]);
  await first.untilHere([freelance]);
});

test.each([
  { name: "announces more than 16 MB", bad: Buffer.from(new Uint32Array([16_777_217]).buffer) },
  { name: "sends text that isn't JSON", bad: Buffer.from(new Uint32Array([0]).buffer) },
])("a helper that $name is dropped, and the others stay", async ({ bad }) => {
  const { peer, file } = await startAlone(acme);
  const { peer: other } = await startAlone(home);
  const socket = await connectRaw(file);
  socket.resume();
  socket.write(frame(helloFrom(freelance)));
  await peer.untilHere([home, freelance]);

  const closed = once(socket, "close");
  socket.write(bad);

  await closed;
  await peer.untilHere([home]);
  await other.end();
  await peer.untilHere([]);
});

test("a file that is about to be renamed is kept, and one that has vanished is passed over", async () => {
  writeFileSync(join(folder, "0a1b2c3d.new"), "");
  // A link to nothing is what a file looks like when it goes after the folder was read.
  symlinkSync(join(folder, "gone"), join(folder, "4e5f6a7b.sock"));

  const { peer } = await startAlone(acme);

  expect(peer.lists()).toEqual([[]]);
  expect(existsSync(join(folder, "0a1b2c3d.new"))).toBe(true);
});
