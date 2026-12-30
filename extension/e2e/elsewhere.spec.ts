import { chromium, expect } from "@playwright/test";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { idFromKey, test } from "./extension.ts";

const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));
const HOME = "8b6a3b0e-3f0c-4f9e-9f57-2f1f5d3a1c11";

/** Stands for a helper that can search, with one tab open in a profile named Home. */
const standIn = (log: string) => `#!${process.execPath}
const { appendFileSync } = require("node:fs");
let held = Buffer.alloc(0);
function send(message) {
  const body = Buffer.from(JSON.stringify(message));
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  process.stdout.write(Buffer.concat([size, body]));
}
const others = [{ id: "${HOME}", name: "Home", here: true }];
const tab = { tab: 7, title: "Backoff, a card game", url: "https://games.example/backoff" };
process.stdin.on("data", (chunk) => {
  held = Buffer.concat([held, chunk]);
  while (held.length >= 4 && held.length >= 4 + held.readUInt32LE(0)) {
    const end = 4 + held.readUInt32LE(0);
    const message = JSON.parse(held.subarray(4, end).toString());
    held = held.subarray(end);
    appendFileSync(${JSON.stringify(log)}, JSON.stringify(message) + "\\n");
    const { type, requestId } = message;
    if (type === "hello") {
      send({ type: "welcome", protocol: 1, others, shared: null, expect: [], version: "2.0.0", can: ["search"] });
    }
    if (type === "search") send({ type: "results", requestId, profiles: [{ id: "${HOME}", name: "Home", tabs: [tab] }] });
    if (type === "show") send({ type: "answer", requestId, result: "done" });
  }
});
`;

test("the popup's gear opens Settings", async ({ context, origin }) => {
  const popup = await context.newPage();
  await popup.goto(`${origin}/popup.html`);
  const opened = context.waitForEvent("page");
  await popup.getByRole("button", { name: "Settings" }).click();
  await expect.poll(async () => (await opened).url()).toBe(`${origin}/rules.html`);
});

test("search finds a tab in another profile and asks it to show it @smoke", async () => {
  const folder = await mkdtemp(join(tmpdir(), "layby-"));
  const log = join(folder, "heard.jsonl");
  const program = join(folder, "stand-in.cjs");
  const id = await idFromKey(build);
  await writeFile(program, standIn(log));
  await chmod(program, 0o755);
  await mkdir(join(folder, "NativeMessagingHosts"));
  await writeFile(
    join(folder, "NativeMessagingHosts", "layby.helper.json"),
    JSON.stringify({
      name: "layby.helper",
      description: "Stands for Layby's helper in a test",
      path: program,
      type: "stdio",
      allowed_origins: [`chrome-extension://${id}/`],
    }),
  );
  const context = await chromium.launchPersistentContext(folder, {
    channel: "chromium",
    args: [`--disable-extensions-except=${build}`, `--load-extension=${build}`],
  });
  try {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await popup.getByRole("textbox").fill("backoff");
    const result = popup.getByRole("button", { name: /Backoff, a card game/ });
    await expect(result).toContainText("Open in Home");
    await result.click();
    await expect
      .poll(() => readFile(log, "utf8"))
      .toMatch(new RegExp(`"type":"show","requestId":"[^"]+","to":"${HOME}","tab":7`));
  } finally {
    await context.close();
    await rm(folder, { recursive: true, force: true });
  }
});
