import { now } from "../../chrome/clock";
import { loadSettings, saveSettings } from "../../chrome/settings";
import type { Feature } from "../../tabs/feature";
import type { Answer } from "../../tabs/messages";

async function turn(linksOn: boolean): Promise<Answer> {
  await saveSettings({ ...(await loadSettings(now())), linksOn });
  return { ok: true, undo: null };
}

/** Turns links from other apps on and off in this profile. */
export const linksFeature: Feature = {
  name: "links",
  answer(_keeper, message) {
    return message.do === "links" ? turn(message.on) : undefined;
  },
};
