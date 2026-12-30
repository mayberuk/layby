import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { connect, createServer, type Socket } from "node:net";
import type { Profile } from "@layby/shared/protocol";

import { createReader, frame } from "./frames";
import { readPeerMessage, type PeerMessage } from "./peer-messages";

export type { PeerMessage } from "./peer-messages";

const GREET_WITHIN = 1000;

export type Peers = {
  /** Each other profile once, never this one. */
  here(): Profile[];
  /** False when that profile isn't here. */
  send(profileId: string, message: PeerMessage): boolean;
  tellAll(message: PeerMessage): void;
  stop(): void;
};

type MeetOptions = {
  folder: string;
  hello(): Extract<PeerMessage, { type: "hello" }>;
  /** What a profile must know before it carries on starting. */
  beforeGreeted(profileId: string): PeerMessage[];
  /** Everything except `greeted`. It can be called before `meet` resolves. */
  onMessage(from: string, message: PeerMessage): void;
  /** Someone came, went or was renamed. It can be called before `meet` resolves. */
  onChange(): void;
};

/**
 * Joins the other helpers that share `folder`, and makes it the working folder.
 * Resolves once each has greeted this one or gone, or after a second.
 */
export async function meet(options: MeetOptions): Promise<Peers> {
  const ownId = options.hello().profile.id;
  const connections = new Set<Socket>();
  const known = new Map<string, { name: string; newestLast: Socket[] }>();
  let lastList = JSON.stringify([]);
  let stopped = false;

  function here(): Profile[] {
    return [...known].filter(([id]) => id !== ownId).map(([id, { name }]) => ({ id, name }));
  }

  function reportChange(): void {
    const list = JSON.stringify(here());
    if (stopped || list === lastList) return;
    lastList = list;
    options.onChange();
  }

  function talk(socket: Socket, onGreeted: () => void): void {
    let from: string | null = null;

    function handle(message: PeerMessage): void {
      if (message.type === "hello") {
        if (from !== null) return;
        from = message.profile.id;
        const sockets = known.get(from)?.newestLast ?? [];
        known.set(from, { name: message.profile.name, newestLast: [...sockets, socket] });
        for (const first of options.beforeGreeted(from)) socket.write(frame(first));
        socket.write(frame({ type: "greeted" }));
        reportChange();
        options.onMessage(from, message);
        return;
      }
      if (from === null) return;
      if (message.type === "greeted") return onGreeted();
      if (message.type === "rename") {
        known.get(from)!.name = message.name;
        reportChange();
      }
      options.onMessage(from, message);
    }

    const read = createReader(
      (raw) => {
        if (socket.destroyed) return;
        const message = readPeerMessage(raw);
        if (message) handle(message);
        else console.error(`ignored a message from another helper: ${typeOf(raw)}`);
      },
      (why) => {
        console.error(`dropped another helper: ${why}`);
        socket.destroy();
      },
    );

    socket.on("data", read);
    socket.on("close", () => {
      connections.delete(socket);
      const profile = from === null ? undefined : known.get(from);
      if (from === null || !profile) return;
      profile.newestLast = profile.newestLast.filter((other) => other !== socket);
      if (profile.newestLast.length === 0) known.delete(from);
      reportChange();
    });

    connections.add(socket);
    socket.write(frame(options.hello()));
  }

  function join(file: string): Promise<void> {
    return new Promise((resolve) => {
      const socket = connect({ path: file });
      socket.on("connect", () => talk(socket, resolve));
      socket.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "ECONNREFUSED") rmSync(file, { force: true });
      });
      socket.on("close", () => resolve());
    });
  }

  mkdirSync(options.folder, { recursive: true, mode: 0o700 });
  // macOS allows about 100 characters for a socket's path, so sockets are opened by file name.
  process.chdir(options.folder);

  const server = createServer((socket) => {
    socket.on("error", () => {});
    talk(socket, () => {});
  });
  server.on("error", (error: NodeJS.ErrnoException) => {
    console.error(`can't listen for other helpers: ${error.code}`);
  });

  const name = randomBytes(4).toString("hex");
  const ownFile = `${name}.sock`;
  server.listen({ path: `${name}.new` });
  await once(server, "listening");
  // The final name must exist before looking for others, or two starting together could miss each
  // other. It mustn't exist before this one answers, or another would take it for a dead one.
  renameSync(`${name}.new`, ownFile);

  const others = readdirSync(".").filter((file) => file.endsWith(".sock") && file !== ownFile);
  let timer: NodeJS.Timeout | undefined;
  const tooLong = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, GREET_WITHIN);
  });
  await Promise.race([Promise.all(others.map(join)), tooLong]);
  clearTimeout(timer);

  return {
    here,
    send(profileId, message) {
      if (profileId === ownId) return false;
      const socket = known.get(profileId)?.newestLast.findLast((each) => each.writable);
      socket?.write(frame(message));
      return socket !== undefined;
    },
    // Every connection, even one that hasn't said hello: it may have been sent a hello that this
    // message makes out of date. A profile with two connections gets the message twice.
    tellAll(message) {
      for (const socket of connections) socket.write(frame(message));
    },
    stop() {
      stopped = true;
      rmSync(ownFile, { force: true });
      server.close();
      for (const socket of connections) socket.destroy();
    },
  };
}

function identify(socketFile: string): Promise<Profile | null> {
  return new Promise((resolve) => {
    const socket = connect(socketFile);
    const deadline = setTimeout(() => finish(null), GREET_WITHIN);
    function finish(profile: Profile | null) {
      socket.destroy();
      clearTimeout(deadline);
      resolve(profile);
    }
    socket.on("error", () => finish(null));
    socket.on("close", () => finish(null));
    socket.on(
      "data",
      createReader(
        (raw) => {
          const hello = readPeerMessage(raw);
          finish(hello?.type === "hello" ? hello.profile : null);
        },
        () => finish(null),
      ),
    );
  });
}

export async function inspectPeers(folder: string): Promise<Profile[]> {
  const cwd = process.cwd();
  try {
    process.chdir(folder);
  } catch {
    return [];
  }
  try {
    const sockets = readdirSync(".", { withFileTypes: true });
    const profiles = await Promise.all(
      sockets
        .filter((socket) => socket.isSocket() && socket.name.endsWith(".sock"))
        .map((socket) => identify(socket.name)),
    );
    return profiles.filter((profile): profile is Profile => profile !== null);
  } finally {
    process.chdir(cwd);
  }
}

function typeOf(raw: unknown): string {
  const type = typeof raw === "object" && raw !== null && "type" in raw ? raw.type : undefined;
  return typeof type === "string" ? type.slice(0, 40) : "no type";
}
