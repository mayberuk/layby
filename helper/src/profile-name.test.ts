import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { readProfileName } from "./profile-name";

function browserWith(localState: string) {
  const browser = mkdtempSync(join(tmpdir(), "layby-"));
  writeFileSync(join(browser, "Local State"), localState);
  return browser;
}

const named = (name: unknown) =>
  JSON.stringify({ profile: { info_cache: { "Profile 1": { name } } } });

test("a profile has the name Chrome keeps for its folder", () => {
  const info_cache = { Default: { name: "Acme" }, "Profile 1": { name: "Freelance", other: 1 } };
  const browser = browserWith(JSON.stringify({ profile: { info_cache }, more: true }));

  expect(readProfileName(browser, "Default")).toBe("Acme");
  expect(readProfileName(browser, "Profile 1")).toBe("Freelance");
});

test("a browser folder with no Local State gives no name", () => {
  expect(readProfileName(mkdtempSync(join(tmpdir(), "layby-")), "Default")).toBeNull();
});

test.each([
  ["cut short", named("Acme").slice(0, -3)],
  ["not an object", "null"],
  ["without profiles", "{}"],
  ["without this folder", JSON.stringify({ profile: { info_cache: {} } })],
  ["with a name that isn't text", named(7)],
  ["with an empty name", named("")],
  ["with a name too long to pass on", named("a".repeat(101))],
])("a Local State %s gives no name", (_, localState) => {
  expect(readProfileName(browserWith(localState), "Profile 1")).toBeNull();
});
