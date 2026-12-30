import { statSync, watch, type FSWatcher } from "node:fs";
import { join } from "node:path";
import {
  type Expected,
  type FromHelper,
  inParts,
  isNewer,
  merged,
  type OtherProfile,
  PROTOCOL,
  readToHelper,
  type ToHelper,
} from "@layby/shared/protocol";

import { openArguments, parentProgram, startBrowser, webAddress } from "./browser";
import { createReader, frame } from "./frames";
import { allowedExtension, knownBrowserFolders } from "./install";
import { meet, type PeerMessage } from "./peers";
import { locateProfile } from "./profile-folder";
import { forgetUnlocated, openRecords, readSavedProfile } from "./records";
import { createRequests } from "./requests";
import { relaySearch } from "./search";
import { helperVersion, newerVersion } from "./version";

type Hello = Extract<ToHelper, { type: "hello" }>;
type Send = (message: FromHelper) => void;

export async function connect(
  installedFolder: string,
  origin: string,
  canRestart: boolean,
): Promise<void> {
  process.umask(0o077);
  const program = parentProgram();
  const extension = allowedExtension(installedFolder);
  if (!extension || origin !== `chrome-extension://${extension}/`) process.exit(1);

  let sequence = 0;
  function send(message: FromHelper) {
    for (const part of inParts(message, ++sequence)) process.stdout.write(frame(part));
  }

  let session: ReturnType<typeof joinProfiles> | undefined;
  let incompatible = false;
  let stopping = false;
  async function stop(replaced = false) {
    if (stopping) return;
    stopping = true;
    (await session)?.stop();
    if (replaced) {
      send({ type: "replaced" });
      await new Promise<void>((resolve) => process.stdout.write("", () => resolve()));
    }
    process.exit(0);
  }

  const read = createReader(
    (raw) => {
      if (incompatible || stopping) return;
      const message = readToHelper(raw);
      if (!message) return console.error("ignored an unknown message from Layby");
      if (session) {
        if (message.type !== "hello") void session.then((ready) => ready.receive(message));
      } else if (message.type === "hello") {
        if (message.protocol !== PROTOCOL) {
          incompatible = true;
          send({ type: "wrong-version", protocol: PROTOCOL });
        } else {
          session = joinProfiles(installedFolder, extension, program, message, send);
        }
      }
    },
    (why) => {
      console.error(why);
      void stop();
    },
  );

  process.once("SIGTERM", () => void stop());
  process.once("SIGINT", () => void stop());
  if (canRestart) process.once("SIGUSR2", () => void stop(true));
  for await (const chunk of process.stdin) read(chunk);
  await stop();
}

async function joinProfiles(
  installedFolder: string,
  extension: string,
  program: string | null,
  hello: Hello,
  send: Send,
) {
  const candidates = [...new Set([installedFolder, ...knownBrowserFolders()])];
  const id = hello.profile.id;
  const location = await locateProfile(candidates, extension, hello.mark);
  const savedLocations = location
    ? []
    : candidates.flatMap((browserFolder) => {
        const saved = readSavedProfile(browserFolder, id);
        return saved?.folder ? [{ browserFolder, folder: saved.folder }] : [];
      });
  const previous = savedLocations.length === 1 ? savedLocations[0] : undefined;
  const { browserFolder, folder } = location ??
    previous ?? {
      browserFolder: installedFolder,
      folder: null,
    };
  const savedProfile = readSavedProfile(browserFolder, id);
  const profile = {
    id,
    name: location?.name ?? savedProfile?.name ?? hello.profile.name,
  };
  const lookup = location ? (location.name ? undefined : "name") : "folder";
  const records = openRecords(browserFolder);
  records.save({ ...profile, folder, lookup });
  if (location) {
    for (const candidate of candidates) {
      if (candidate !== browserFolder) forgetUnlocated(candidate, id);
    }
  }
  const welcome = {
    type: "welcome" as const,
    protocol: PROTOCOL,
    version: helperVersion,
    can: ["search"],
    name: profile.name,
  };
  if (!folder) {
    send({ ...welcome, others: [], expect: [], shared: null });
    return {
      receive(message: Exclude<ToHelper, Hello>) {
        if (message.type === "open" || message.type === "show") {
          send({ type: "answer", requestId: message.requestId, result: "no-such-profile" });
        } else if (message.type === "search") {
          send({ type: "results", requestId: message.requestId, profiles: [] });
        }
      },
      stop() {},
    };
  }
  const saved = records.shared();
  let shared = hello.shared ? merged(hello.shared, saved) : saved;
  const initial = shared && isNewer(shared, hello.shared) ? shared : null;
  if (shared) records.saveShared(shared);

  const requests = createRequests((requestId, result) =>
    send({ type: "answer", requestId, result }),
  );
  const askedBy = new Map<string, string>();
  const expected = new Map<string, Expected>();
  const waiting: FromHelper[] = [];
  let welcomed = false;
  let last: OtherProfile[] = [];
  const searches = relaySearch(() => peers, notify);
  let newest = hello.version;

  function notify(message: FromHelper) {
    if (welcomed) send(message);
    else waiting.push(message);
  }

  const knownFolders = new Set<string>();
  function exists(directory: string) {
    return statSync(join(browserFolder, directory), { throwIfNoEntry: false })?.isDirectory();
  }

  function others() {
    const list = new Map<string, OtherProfile>();
    knownFolders.clear();
    for (const { id, name, folder } of records.profiles()) {
      if (id === profile.id || !folder) continue;
      knownFolders.add(folder);
      if (exists(folder)) list.set(id, { id, name, here: false });
    }
    for (const peer of peers.here()) list.set(peer.id, { ...peer, here: true });
    return [...list.values()].sort(
      (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
    );
  }

  function changed() {
    if (!welcomed) return;
    const next = others();
    if (JSON.stringify(next) === JSON.stringify(last)) return;
    for (const { id, here } of last) {
      if (here && !next.some((other) => other.id === id && other.here)) {
        requests.left(id);
        searches.left(id);
        for (const [requestId, from] of askedBy) {
          if (from === id) askedBy.delete(requestId);
        }
      }
    }
    last = next;
    send({ type: "others", others: next });
  }

  function fromPeer(from: string, message: PeerMessage) {
    switch (message.type) {
      case "hello":
      case "share":
        if (
          message.type === "hello" &&
          message.version &&
          newest &&
          newerVersion(message.version, newest)
        ) {
          newest = message.version;
          if (welcomed) send({ type: "update", version: newest });
        }
        if (message.shared) {
          const next = merged(message.shared, shared);
          if (!isNewer(next, shared)) break;
          shared = next;
          records.saveShared(shared);
          notify({ type: "share", shared });
        }
        break;
      case "open":
      case "expect": {
        const { requestId, reason = "rule" } = message;
        const url = webAddress(message.url);
        // Dropped, not answered: this can run before `meet` resolves, when `peers` isn't set yet.
        if (!url) break;
        askedBy.set(requestId, from);
        if (!welcomed && message.type === "expect") {
          expected.set(requestId, { requestId, from, url, reason });
        } else notify({ ...message, url, reason });
        break;
      }
      case "answer":
        requests.settle(message.requestId, message.result, from);
        break;
      case "find":
        searches.find(from, message.requestId, message.query);
        break;
      case "found":
        searches.received(from, message.requestId, message.tabs);
        break;
      case "show":
        askedBy.set(message.requestId, from);
        notify({ ...message, from });
        break;
    }
  }

  const peers = await meet({
    folder: join(browserFolder, "Layby", `v${PROTOCOL}`, "live"),
    hello: () => ({ type: "hello", profile, shared, version: hello.version }),
    beforeGreeted: (id) =>
      requests.expectedBy(id).map((item) => ({
        type: "expect",
        from: profile.id,
        ...item,
      })),
    onMessage: fromPeer,
    onChange: changed,
  });
  // Without a watch, a removed profile is only noticed at the next change. That beats not starting.
  function watchFolder(): FSWatcher | null {
    try {
      return watch(browserFolder, folderChanged).on("error", () => {});
    } catch {
      return null;
    }
  }
  let watcher = watchFolder();
  function folderChanged(event: string, name: string | null) {
    if (event !== "rename" || (name && !knownFolders.has(name))) return;
    // Bun can merge a deletion and immediate recreation of the same folder on one watcher.
    watcher?.close();
    watcher = watchFolder();
    changed();
  }
  last = others();
  send({
    ...welcome,
    others: last,
    expect: [...expected.values()],
    shared: initial,
  });
  welcomed = true;
  expected.clear();
  for (const message of waiting.splice(0)) send(message);
  if (newest && newest !== hello.version) send({ type: "update", version: newest });

  async function open(message: Extract<ToHelper, { type: "open" }>) {
    const { to, requestId, reason } = message;
    const url = webAddress(message.url);
    if (!url) return send({ type: "answer", requestId, result: "refused" });
    // send is synchronous. Register once with the right deadline before any reply can arrive.
    if (peers.send(to, { type: "open", requestId, from: profile.id, url, reason })) {
      requests.add({ requestId, to, url, reason }, "open");
      return;
    }
    const directory = records.profiles().find((record) => record.id === to)?.folder;
    if (to === profile.id || !directory || !exists(directory)) {
      return send({ type: "answer", requestId, result: "no-such-profile" });
    }
    requests.add({ requestId, to, url, reason }, "closed");
    if (!program || !(await startBrowser(program, openArguments(browserFolder, directory, url)))) {
      requests.settle(requestId, "cannot-start");
    }
  }

  return {
    receive(message: Exclude<ToHelper, Hello>) {
      switch (message.type) {
        case "rename":
          profile.name = message.name;
          records.save({ ...profile, folder, lookup });
          peers.tellAll(message);
          break;
        case "share": {
          const next = merged(message.shared, shared);
          if (isNewer(next, shared)) {
            shared = next;
            records.saveShared(shared);
            peers.tellAll({ ...message, shared });
          }
          if (shared && isNewer(shared, message.shared)) send({ type: "share", shared });
          break;
        }
        case "open":
          void open(message);
          break;
        case "search":
          searches.search(message.requestId, message.query);
          break;
        case "found":
          searches.found(message.requestId, message.tabs);
          break;
        case "show": {
          const { to, requestId, tab } = message;
          if (peers.send(to, { type: "show", requestId, tab })) {
            requests.add(message, "open");
          } else {
            send({ type: "answer", requestId, result: "no-such-profile" });
          }
          break;
        }
        case "answer": {
          const from = askedBy.get(message.requestId);
          askedBy.delete(message.requestId);
          if (from) peers.send(from, message);
        }
      }
    },
    stop() {
      watcher?.close();
      requests.stop();
      searches.stop();
      peers.stop();
    },
  };
}
