import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "./extension.ts";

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

test("the built extension contains none of the test tools", () => {
  const build = fileURLToPath(new URL("../.output/chrome-mv3", import.meta.url));
  const files = globSync("**/*.{js,html,json,css}", { cwd: build });
  expect(files).toContain("manifest.json");

  // The second is from an error message, which survives minifying where a function's name may not.
  const found = files.filter((file) =>
    /pretendChrome|pretend Chrome/.test(readFileSync(`${build}/${file}`, "utf8")),
  );
  expect(found).toEqual([]);
});
