import { execFileSync } from "node:child_process";

import type { Registration } from "./install";

function processes() {
  const uid = process.getuid?.();
  const found = new Map<number, string>();
  try {
    const list = execFileSync("/bin/ps", ["-axww", "-o", "pid=,uid=,command="], {
      encoding: "utf8",
    });
    for (const line of list.split("\n")) {
      const fields = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
      if (fields && Number(fields[2]) === uid) found.set(Number(fields[1]), fields[3]!);
    }
  } catch (error) {
    console.error(`Could not look for running Layby helpers: ${String(error)}`);
  }
  return found;
}

export function prepareRestart(registrations: Registration[]): () => void {
  if (!registrations.length) return () => {};
  const commands = new Map<string, "SIGUSR2" | "SIGTERM">(
    registrations.map(
      ({ program, command, folder, origin }) =>
        [
          `${program} ${command} ${folder} ${origin}`,
          command === "connect-v2" ? "SIGUSR2" : "SIGTERM",
        ] as const,
    ),
  );
  const previous = processes();
  return () => {
    for (const [pid, command] of processes()) {
      const signal = commands.get(command);
      if (!signal || previous.get(pid) !== command) continue;
      try {
        process.kill(pid, signal);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
          console.error(`Could not stop a running Layby helper: ${String(error)}`);
        }
      }
    }
  };
}
