import { EXTENSION_ID } from "@layby/shared/protocol";
import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, idFromKey, test } from "./extension.ts";

const firstThing = {
  popup: { role: "textbox", name: "Find any tab, open or closed" },
  rules: { role: "heading", name: "Rules" },
} as const;

for (const [page, { role, name }] of Object.entries(firstThing)) {
  test(`${page} page opens without errors`, { tag: "@smoke" }, async ({ context, origin }) => {
    const tab = await context.newPage();
    const errors: string[] = [];
    tab.on("console", (message) => message.type() === "error" && errors.push(message.text()));
    tab.on("pageerror", (error) => errors.push(error.message));

    await tab.goto(`${origin}/${page}.html`);

    await expect(tab.getByRole(role, { name })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));

test("the extension has the id its key gives, and asks for no access to web pages", async ({
  origin,
}) => {
  const manifest = JSON.parse(readFileSync(`${build}/manifest.json`, "utf8")) as Record<
    string,
    unknown
  >;

  expect(origin).toBe(`chrome-extension://${await idFromKey(build)}`);
  // The helper's install allows this one, without being told.
  expect(await idFromKey(build)).toBe(EXTENSION_ID);
  expect((manifest.permissions as string[]).toSorted()).toEqual([
    "alarms",
    "favicon",
    "nativeMessaging",
    "storage",
    "tabGroups",
    "tabs",
    "webNavigation",
  ]);
  for (const none of [
    "host_permissions",
    "optional_permissions",
    "optional_host_permissions",
    "content_scripts",
    "web_accessible_resources",
  ]) {
    expect(manifest[none]).toBeUndefined();
  }
});

test("the built extension contains none of the test tools", () => {
  const files = globSync("**/*.{js,html,json,css}", { cwd: build });
  expect(files).toContain("manifest.json");

  // The second is from an error message, which survives minifying where a function's name may not.
  const found = files.filter((file) =>
    /pretendChrome|pretend Chrome/.test(readFileSync(`${build}/${file}`, "utf8")),
  );
  expect(found).toEqual([]);
});
