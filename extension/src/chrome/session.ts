import type { OtherProfile } from "@layby/shared/protocol";
import * as v from "valibot";
import { announce } from "./changes";

/** False after Chrome starts or Layby reloads. */
export async function sessionKnown(): Promise<boolean> {
  const { session } = await chrome.storage.session.get("session");
  return session !== undefined;
}

/** Call only after the first comparison is saved. */
export async function rememberSession(): Promise<void> {
  await chrome.storage.session.set({ session: true });
}

const STARTED = "startedAt";

/** When Chrome started or Layby reloaded, as noted by the first call since. */
export async function startedAt(now: number): Promise<number> {
  const { [STARTED]: kept } = await chrome.storage.session.get(STARTED);
  const read = v.safeParse(v.number(), kept);
  if (read.success) return read.output;
  await chrome.storage.session.set({ [STARTED]: now });
  return now;
}

const DRAG = "drag";

/** Chrome's ids of groups the person dragged, which the saved order hasn't followed yet. */
export async function unfinishedDrag(): Promise<number[]> {
  const { [DRAG]: kept } = await chrome.storage.session.get(DRAG);
  const read = v.safeParse(v.array(v.number()), kept);
  return read.success ? read.output : [];
}

export async function rememberDrag(groupIds: number[]): Promise<void> {
  const earlier = await unfinishedDrag();
  await chrome.storage.session.set({ [DRAG]: [...new Set([...earlier, ...groupIds])] });
}

export async function forgetDrag(): Promise<void> {
  await chrome.storage.session.remove(DRAG);
}

const HELPER_STATES = [
  "connecting",
  "here",
  "not-installed",
  "not-allowed",
  "stopped",
  "old-helper",
  "old-layby",
] as const;
export type HelperState = (typeof HELPER_STATES)[number];
export type ProfilesView = {
  helper: HelperState;
  others: OtherProfile[];
  /** The helper's own version and what it can do, from its welcome. */
  version?: string;
  can?: string[];
  /** This profile's name, from the same welcome. */
  name?: string;
};

const ProfilesSchema = v.object({
  helper: v.picklist(HELPER_STATES),
  others: v.array(v.object({ id: v.string(), name: v.string(), here: v.boolean() })),
  version: v.optional(v.string()),
  can: v.optional(v.array(v.string())),
  name: v.optional(v.string()),
});

export async function loadProfiles(): Promise<ProfilesView> {
  const { profiles } = await chrome.storage.session.get("profiles");
  const read = v.safeParse(ProfilesSchema, profiles);
  return read.success ? read.output : { helper: "connecting", others: [] };
}

export async function saveProfiles(view: ProfilesView): Promise<void> {
  await chrome.storage.session.set({ profiles: view });
  announce("profiles");
}
