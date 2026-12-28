import { safeParse } from "valibot";
import { expect, test } from "vite-plus/test";
import { newSettings, SettingsSchema } from "./index";

test("new settings store version 1 and the supplied installation time", () => {
  const expected = { version: 1, installedAt: 5 };
  const { success, output } = safeParse(SettingsSchema, expected);

  expect(newSettings(5)).toStrictEqual(expected);
  expect({ success, output }).toStrictEqual({ success: true, output: expected });
});

test.each([
  ["missing installation time", { version: 1 }],
  ["unknown version", { version: 2, installedAt: 5 }],
])("settings reject %s", (_, raw) => {
  expect(safeParse(SettingsSchema, raw).success).toBe(false);
});
