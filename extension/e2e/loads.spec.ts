import { expect, test } from "./extension.ts";

for (const page of ["popup", "rules"]) {
  test(`${page} page opens without errors`, { tag: "@smoke" }, async ({ context, origin }) => {
    const tab = await context.newPage();
    const errors: string[] = [];
    tab.on("console", (message) => message.type() === "error" && errors.push(message.text()));
    tab.on("pageerror", (error) => errors.push(error.message));

    await tab.goto(`${origin}/${page}.html`);

    await expect(tab.getByRole("heading", { name: "Layby" })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
