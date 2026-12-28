import * as v from "valibot";

export const SettingsSchema = v.object({
  version: v.literal(1),
  installedAt: v.number(),
});

export type Settings = v.InferOutput<typeof SettingsSchema>;

export function newSettings(now: number): Settings {
  return { version: 1, installedAt: now };
}
