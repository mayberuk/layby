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

test("Move replaces the main view and Escape returns to the tab", async ({ page }) => {
  await page.goto("http://127.0.0.1:5179/tabs");
  const current = page.getByRole("region", { name: "Current tab" });
  await current.getByRole("button", { name: "Move", exact: true }).press("Enter");
  await expect(current).toBeHidden();
  await expect(page.getByRole("textbox", { name: "Find any tab, open or closed" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(current).toBeVisible();
});

test("the Rules page offers suggestions and can undo a batch from Welcome", async ({
  panel,
  origin,
}) => {
  const rules = ["acme.example", "home.example"];
  const id = await panel.evaluate(async (sites) => {
    const edits = sites.map((site) => ({ type: "pin-site", id: site, site }));
    const answer = await chrome.runtime.sendMessage<object, { undo: string }>({
      do: "edit",
      edit: { type: "batch", edits },
    });
    return answer.undo;
  }, rules);
  await panel.goto(`${origin}/rules.html#added=2&undo=${id}`);
  await expect(panel.getByText("2 rules added.", { exact: true })).toBeVisible();
  await expect(panel).toHaveURL(`${origin}/rules.html`);
  for (const site of rules) await expect(panel.locator(`[data-rule="${site}"]`)).toBeVisible();
  await panel.getByRole("button", { name: "Undo", exact: true }).click();
  for (const site of rules) await expect(panel.locator(`[data-rule="${site}"]`)).toHaveCount(0);
  await expect(panel.getByRole("button", { name: "Suggest rules" })).toBeVisible();
});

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
    "offscreen",
    "scripting",
    "storage",
    "tabGroups",
    "tabs",
    "webNavigation",
  ]);
  expect(manifest.optional_host_permissions).toEqual(["http://*/*", "https://*/*"]);
  for (const none of [
    "host_permissions",
    "optional_permissions",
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
