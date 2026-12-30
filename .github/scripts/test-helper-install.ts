import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createReader, frame } from "../../helper/src/frames";
import { EXTENSION_ID, HELPER_NAME, PROTOCOL, readFromHelper } from "../../shared/src/protocol";

const asset = process.argv[2];
assert(asset, "Pass the release asset filename.");

const directory = mkdtempSync(join(tmpdir(), "layby-install-"));
const home = join(directory, "home");
const env = { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, ".config") };
const browser = join(
  home,
  process.platform === "darwin" ? "Library/Application Support/Chromium" : ".config/chromium",
);
const manifest = join(browser, "NativeMessagingHosts", `${HELPER_NAME}.json`);
const program = join(home, ".layby/layby-helper");
const release = join(directory, "release");
const installScript = join(release, "install.sh");
const checksum = join(release, `${asset}.sha256`);

function run(command: string, args: string[], input?: string) {
  const result = spawnSync(command, args, { encoding: "utf8", env, input, timeout: 30_000 });
  if (result.error) throw result.error;
  return result;
}

function succeeded(result: ReturnType<typeof run>) {
  assert.equal(result.status, 0, result.stdout + result.stderr);
}

function install() {
  return run("bash", [
    "-o",
    "pipefail",
    "-c",
    'curl -q -fsSL "$1" | sh',
    "install-test",
    pathToFileURL(installScript).href,
  ]);
}

async function connect(profileId: string) {
  const { path } = JSON.parse(readFileSync(manifest, "utf8"));
  const child = spawn(path, [`chrome-extension://${EXTENSION_ID}/`], {
    env,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const closed = once(child, "close");
  async function stop() {
    child.stdin.end();
    const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
    try {
      const [code] = await closed;
      assert.equal(code, 0, "The native helper should exit cleanly.");
    } finally {
      clearTimeout(timer);
    }
  }

  const welcome = new Promise<void>((resolve, reject) => {
    const read = createReader((raw) => {
      if (readFromHelper(raw)?.type === "welcome") resolve();
    }, reject);
    child.stdout.on("data", read);
    child.stdin.on("error", reject);
    void closed.then(
      () => reject(new Error("The helper exited before welcoming the profile.")),
      reject,
    );
  });
  child.stdin.write(
    frame({
      type: "hello",
      protocol: PROTOCOL,
      profile: { id: profileId, name: "Acme" },
      mark: randomUUID(),
      shared: null,
    }),
  );

  const timer = setTimeout(() => child.kill("SIGKILL"), 5_000);
  try {
    await welcome;
  } finally {
    clearTimeout(timer);
  }
  return { child, stop };
}

try {
  mkdirSync(browser, { recursive: true });
  succeeded(run("sh", [".github/scripts/helper-assets.sh", "binary", release, asset]));
  succeeded(
    run("sh", [
      ".github/scripts/helper-assets.sh",
      "installer",
      release,
      pathToFileURL(release).href,
    ]),
  );

  const source = readFileSync(installScript, "utf8");
  const call = source.lastIndexOf("\ninstall_layby ");
  assert(call > 0, "The installer must be called at the end of the file.");
  run("sh", [], source.slice(0, call));
  assert(
    !existsSync(join(home, ".layby")) && !existsSync(manifest),
    "A truncated script did work.",
  );
  assert.notEqual(run("sh", [], source.slice(0, -1)).status, 0, "A cut-off call must fail.");
  assert(!existsSync(join(home, ".layby")) && !existsSync(manifest), "A partial call did work.");
  console.log("A script cut off before or during its last line did nothing.");

  succeeded(install());
  assert.equal(statSync(program).mode & 0o777, 0o700);
  succeeded(run("cmp", [program, join(release, asset)]));
  assert(existsSync(manifest), "The installed helper must register with Chromium.");
  console.log("The one-line install verified the release binary and registered it.");

  const check = run(program, ["check"]);
  if (
    check.status === 2 &&
    check.stderr.includes("layby-helper install [--extension") &&
    !check.stderr.includes("layby-helper check")
  ) {
    console.log("::notice::This helper build predates the check command.");
  } else {
    succeeded(check);
    process.stdout.write(check.stdout);
  }

  const previous = statSync(program).ino;
  const interrupted = join(home, ".layby/.install");
  mkdirSync(interrupted);
  const blocked = install();
  assert.notEqual(blocked.status, 0);
  assert.match(blocked.stderr, /If no install is running, delete that folder and try again/);
  assert(existsSync(interrupted), "A second install must leave the first install's folder alone.");
  assert.equal(statSync(program).ino, previous);
  rmSync(interrupted, { recursive: true });
  const checked = readFileSync(checksum, "utf8");
  writeFileSync(checksum, `${"0".repeat(64)}  ${asset}\n`);
  const mismatch = install();
  assert.notEqual(mismatch.status, 0);
  assert.match(mismatch.stderr, /SHA-256 checksum/);
  assert.equal(statSync(program).ino, previous);
  succeeded(run("cmp", [program, join(release, asset)]));
  writeFileSync(checksum, checked);
  console.log("A wrong checksum left the existing executable intact.");

  renameSync(browser, `${browser}.saved`);
  const failedRegistration = install();
  assert.notEqual(failedRegistration.status, 0);
  assert.match(failedRegistration.stderr, /Could not register the helper/);
  assert.equal(statSync(program).ino, previous);
  renameSync(`${browser}.saved`, browser);
  console.log("Failed browser registration restored the previous executable.");

  const profileId = randomUUID();
  const running = await connect(profileId);
  try {
    assert.equal(running.child.exitCode, null, "The existing helper must be running when updated.");
    succeeded(install());
    assert.notEqual(
      statSync(program).ino,
      previous,
      "The running executable must be replaced atomically.",
    );
    succeeded(run("cmp", [program, join(release, asset)]));
  } finally {
    await running.stop();
  }
  await (await connect(profileId)).stop();
  console.log("An update replaced a running helper, and a new connection succeeded.");
} finally {
  rmSync(directory, { recursive: true, force: true });
}
