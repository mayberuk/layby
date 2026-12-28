import { safeParse } from "valibot";
import { expect, test } from "vite-plus/test";
import { COLORS, LIMITS, newSettings, newShared, SettingsSchema, SharedSchema } from "./index";

const untouched = {
  changedAt: 0,
  rules: [],
  groups: [],
  order: ["other", "dormant"],
  dormantAfter: 43_200_000,
  closeAfter: 259_200_000,
  linksJoinGroup: false,
};

test("new settings store version 1, the supplied installation time and untouched rules", () => {
  const expected = { version: 1, installedAt: 5, shared: untouched };
  const { success, output } = safeParse(SettingsSchema, expected);

  expect(newSettings(5)).toStrictEqual(expected);
  expect({ success, output }).toStrictEqual({ success: true, output: expected });
});

test("a stored value without shared settings gets untouched ones", () => {
  const { output } = safeParse(SettingsSchema, { version: 1, installedAt: 5 });

  expect(output).toStrictEqual({ version: 1, installedAt: 5, shared: untouched });
  expect(newShared()).toStrictEqual(untouched);
});

test.each([
  ["missing installation time", { version: 1 }],
  ["unknown version", { version: 2, installedAt: 5 }],
])("settings reject %s", (_, raw) => {
  expect(safeParse(SettingsSchema, raw).success).toBe(false);
});

test("the time limits are those in the spec, and grey is never a group colour", () => {
  expect(LIMITS).toEqual([
    1_200_000, 7_200_000, 43_200_000, 86_400_000, 259_200_000, 1_209_600_000,
  ]);
  expect(COLORS).toEqual(["orange", "purple", "blue", "pink", "green", "yellow", "red", "cyan"]);
});

test.each([
  ["orange", true],
  ["grey", false],
  ["teal", false],
])("a %s group passes the schema: %s", (color, passes) => {
  const shared = { ...untouched, groups: [{ id: "g0", name: "Orders", color }] };

  expect(safeParse(SharedSchema, shared).success).toBe(passes);
});

test("a stored rule without a kind is a tab rule, and keeps never close", () => {
  const rule = { id: "a", any: false, conditions: [], then: { close: null } };
  const { output } = safeParse(SharedSchema, { ...untouched, rules: [rule] });

  expect(output).toStrictEqual({ ...untouched, rules: [{ ...rule, when: "tab" }] });
});

test("the profile's id and the members of its rules are read back", () => {
  const settings = {
    version: 1,
    installedAt: 5,
    shared: { ...untouched, members: ["p1", "p2"], copies: { p3: 7 } },
    profileId: "p2",
  };
  const { output } = safeParse(SettingsSchema, settings);

  expect(output).toStrictEqual(settings);
});

test("shared settings reject a member that isn't an id", () => {
  expect(safeParse(SharedSchema, { ...untouched, members: [1] }).success).toBe(false);
});

test.each([true, false, undefined])("link handling saved as %s is read back", (linksOn) => {
  const settings = {
    version: 1,
    installedAt: 5,
    shared: untouched,
    ...(linksOn === undefined ? {} : { linksOn }),
  };

  expect(safeParse(SettingsSchema, settings).output).toStrictEqual(settings);
});

test("settings reject link handling that isn't on or off", () => {
  const settings = { version: 1, installedAt: 5, shared: untouched, linksOn: "yes" };

  expect(safeParse(SettingsSchema, settings).success).toBe(false);
});
