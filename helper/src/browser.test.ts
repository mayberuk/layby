import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, vi } from "vite-plus/test";
import { openArguments, startBrowser, webAddress } from "./browser";

const linux = process.platform === "linux";

function temporary() {
  return mkdtempSync(join(tmpdir(), "layby-"));
}

test("the browser is given the data folder, the profile and the address", () => {
  const url = `https://acme.example/a page?x=1&y="two";z=$(date)`;

  expect(openArguments("/home/acme/.config/chromium", "Profile 1", url)).toEqual([
    "--user-data-dir=/home/acme/.config/chromium",
    "--profile-directory=Profile 1",
    url,
  ]);
});

test("each argument arrives whole, with no shell to split or expand it", async () => {
  const folder = temporary();
  const script = join(folder, "browser.sh");
  const given = join(folder, "given");
  writeFileSync(script, `printf '%s\\n' "$@" > '${given}'\n`);
  const url = `https://acme.example/a page?x=1&y="two";z=$(date)`;

  const started = await startBrowser("/bin/sh", [
    script,
    ...openArguments("/home/acme/My Data", "Profile 1", url),
  ]);

  expect(started).toBe(true);
  expect(readFileSync(given, "utf8")).toBe(
    `--user-data-dir=/home/acme/My Data\n--profile-directory=Profile 1\n${url}\n`,
  );
});

// Standard output belongs to Chrome, and the browser must outlive the helper.
test.runIf(linux)("the browser gets no streams and its own process group", async () => {
  const script = `
    for stream in 0 1 2; do [ /proc/$$/fd/$stream -ef /dev/null ] || exit 1; done
    [ "$(ps -o pgid= -p $$ | tr -d ' ')" = "$$" ]
  `;

  await expect(startBrowser("/bin/sh", ["-c", script])).resolves.toBe(true);
});

test.each([
  ["ends with 3", "/bin/sh", ["-c", "exit 3"], false],
  ["ends with 0", "/bin/sh", ["-c", "exit 0"], true],
  ["is stopped by a signal", "/bin/sh", ["-c", "kill -9 $$"], false],
  ["is missing", "/opt/acme/no-such-browser", [], false],
  ["is given an argument it can't take", "/bin/sh", ["-c", "exit 0\0"], false],
])("a browser that %s", async (_, program, args, started) => {
  await expect(startBrowser(program, args)).resolves.toBe(started);
});

test("a browser still running after 5 seconds counts as started", async () => {
  const stop = join(temporary(), "stop");
  vi.useFakeTimers();
  try {
    let started: boolean | undefined;
    const result = startBrowser("/bin/sh", [
      "-c",
      'while [ ! -e "$0" ]; do sleep 0.05; done; exit 3',
      stop,
    ]).then((value) => (started = value));

    await vi.advanceTimersByTimeAsync(4_999);
    expect(started).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await expect(result).resolves.toBe(true);
  } finally {
    writeFileSync(stop, "");
    vi.useRealTimers();
  }
});

test.each([
  ["https://acme.example/a page?q=1", "https://acme.example/a%20page?q=1"],
  ["http://acme.example", "http://acme.example/"],
  ["HTTPS://ACME.example/Path", "https://acme.example/Path"],
])("the web address %s is opened as %s", (typed, address) => {
  expect(webAddress(typed)).toBe(address);
});

test.each([
  "javascript:alert(1)",
  "file:///etc/passwd",
  "chrome://settings",
  "data:text/html,acme",
  "--flag",
  "acme",
  "",
])("%j is not a web address", (url) => {
  expect(webAddress(url)).toBeNull();
});

const ask = `import(${JSON.stringify(
  pathToFileURL(join(import.meta.dirname, "browser.ts")).href,
)}).then((browser) => process.stdout.write(JSON.stringify(browser.parentProgram())))`;

// The trailing `true` stops bash from replacing itself with the child it runs.
function askedFrom(bash: string, first: string, ...args: string[]): unknown {
  const script = `${first}"$1" -e "$2"; true`;
  const command = ["-c", script, "bash", process.execPath, ask, ...args];
  return JSON.parse(execFileSync(bash, command, { encoding: "utf8" }));
}

test("the parent program is the one that started this process", () => {
  expect(askedFrom("/bin/bash", "")).toBe(realpathSync("/bin/bash"));
});

test.runIf(linux)("a browser that updated itself is found at its old path", () => {
  const copy = join(realpathSync(temporary()), "browser");
  copyFileSync("/bin/bash", copy);
  chmodSync(copy, 0o700);

  expect(askedFrom(copy, 'rm "$3"; : > "$3"; ', copy)).toBe(copy);
});

test.runIf(linux)("a parent whose program is gone gives null", () => {
  const copy = join(realpathSync(temporary()), "browser");
  copyFileSync("/bin/bash", copy);
  chmodSync(copy, 0o700);

  expect(askedFrom(copy, 'rm "$3"; ', copy)).toBeNull();
});
