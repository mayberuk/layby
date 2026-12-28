import { createInterface } from "node:readline";

import { meet, type PeerMessage, type Peers } from "../peers";

/** One line of standard input. Closing it ends the program as a helper ends. */
export type Command = { sendTo: string; message: PeerMessage } | { tellAll: PeerMessage };

export type Line =
  | { event: "message"; from: string; message: PeerMessage }
  | { event: "change"; here: ReturnType<Peers["here"]> | null }
  | { event: "met"; here: ReturnType<Peers["here"]> }
  | { event: "sent"; result: boolean };

function report(line: Line): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

const [folder, id, name, before] = process.argv.slice(2);
if (!folder || !id || !name || !before)
  throw new Error("usage: peer <folder> <id> <name> <before>");
const beforeGreeted = new Map(Object.entries(JSON.parse(before) as Record<string, PeerMessage[]>));

let peers: Peers | null = null;
peers = await meet({
  folder,
  hello: () => ({ type: "hello", profile: { id, name }, shared: null }),
  beforeGreeted: (profileId) => beforeGreeted.get(profileId) ?? [],
  onMessage: (from, message) => report({ event: "message", from, message }),
  onChange: () => report({ event: "change", here: peers?.here() ?? null }),
});
report({ event: "met", here: peers.here() });

const input = createInterface({ input: process.stdin });
input.on("line", (line) => {
  const command = JSON.parse(line) as Command;
  if ("tellAll" in command) peers.tellAll(command.tellAll);
  else report({ event: "sent", result: peers.send(command.sendTo, command.message) });
});
input.on("close", () => peers.stop());
