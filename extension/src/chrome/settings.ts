import { newSettings, type Settings, SettingsSchema } from "@layby/shared";
import * as v from "valibot";
import { announce } from "./changes";

export async function loadSettings(now: number): Promise<Settings> {
  const { settings: saved } = await chrome.storage.local.get("settings");
  const result = v.safeParse(SettingsSchema, saved);
  if (result.success) return result.output;

  const settings = newSettings(now);
  await chrome.storage.local.set<Record<string, unknown>>(
    saved === undefined ? { settings } : { settings, "settings.broken": saved },
  );
  return settings;
}

export async function saveSettings(settings: Settings): Promise<void> {
  await chrome.storage.local.set({ settings });
  announce("settings");
}
