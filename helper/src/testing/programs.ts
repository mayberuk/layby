import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJoiner, readFromHelper, type FromHelper } from "@layby/shared/protocol";

import { createReader, frame } from "../frames";

export function buildPrograms() {
  const cwd = join(import.meta.dirname, "../..");
  const folder = mkdtempSync(join(tmpdir(), "layby-programs-"));
  const helper = join(folder, "layby-helper");
  const browser = join(folder, "pretend-browser");
  const { scripts } = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8"));
  const [command, ...args] = scripts.build.split(" ");
  execFileSync(command, [...args.slice(0, -1), helper], { cwd });
  execFileSync(
    command,
    [...args.slice(0, -3), "src/testing/pretend-browser.ts", "--outfile", browser],
    { cwd },
  );
  return { folder, helper, browser };
}

export function start(browser: string, folder: string, origin: string) {
  const child = spawn(browser, [folder, origin], {
    env: { ...process.env, HOME: folder, XDG_CONFIG_HOME: folder, HELIUM_CONFIG_HOME: folder },
  });
  const messages: FromHelper[] = [];
  const joinParts = createJoiner();
  let bytesRead = 0;
  let framed = 0;
  let error = "";
  let stderr = "";
  let ended = false;
  let wake = () => {};

  const read = createReader(
    (raw) => {
      const bytes = frame(raw).length;
      framed += bytes;
      if (bytes - 4 > 1024 * 1024) error = "oversized frame";
      const whole = joinParts(raw);
      if (whole === null) return;
      const message = readFromHelper(whole);
      if (message) messages.push(message);
      else error = "unknown helper output";
      wake();
    },
    (why) => {
      error = why;
      wake();
    },
  );
  child.stdout.on("data", (chunk: Buffer) => {
    bytesRead += chunk.length;
    read(chunk);
  });
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
  });
  const exit = once(child, "close").then(([code]) => {
    ended = true;
    wake();
    return code as number | null;
  });

  return {
    messages,
    exited: () => exit,
    async silentExit() {
      if (bytesRead) throw new Error("unexpected output");
      return Promise.race([exit, once(child.stdout, "data").then(() => "unexpected output")]);
    },
    get stderr() {
      return stderr;
    },
    send(...messages: unknown[]) {
      child.stdin.write(Buffer.concat(messages.map(frame)));
    },
    async next(type?: FromHelper["type"]) {
      for (;;) {
        if (error) throw new Error(error);
        const index = messages.findIndex((message) => !type || message.type === type);
        if (index !== -1) return messages.splice(index, 1)[0]!;
        if (ended) throw new Error(`helper ended early: ${stderr}`);
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    },
    async stop(signal?: "SIGINT" | "SIGTERM") {
      if (signal) child.kill(signal);
      else child.stdin.end();
      const code = await exit;
      if (error || bytesRead !== framed)
        throw new Error(error || `${bytesRead - framed} stray bytes`);
      return code;
    },
  };
}
