import { now } from "../../chrome/clock";
import { loadSettings, saveSettings } from "../../chrome/settings";
import { type DecidedLink, sendTab } from "../../profiles/send-tab";
import type { Feature, Round } from "../../tabs/feature";
import type { Answer } from "../../tabs/messages";
import type { OpenTab } from "../../tabs/saved-tab";
import { decide } from "./decide";

async function turn(linksOn: boolean): Promise<Answer> {
  await saveSettings({ ...(await loadSettings(now())), linksOn });
  return { ok: true, undo: null };
}

/** Decides once about each link from another app, and sends those that belong elsewhere. */
async function round({ keeper, saved, settings, rules }: Round): Promise<boolean> {
  const view = keeper.profiles?.view();
  if (!settings.linksOn || !view || view.helper === "connecting") return false;
  const put: OpenTab[] = [];
  const sends: { key: string; to: string; link: DecidedLink }[] = [];
  for (const { arrival, ...tab } of saved) {
    if (!arrival) continue;
    put.push({ ...tab, fromApp: true });
    const { asked } = arrival;
    const to = decide({ ...tab, asked }, rules, view);
    if (to !== null) sends.push({ key: tab.key, to, link: { decided: tab.url, asked } });
  }
  if (put.length === 0) return false;

  // Before sending, so that a stop in between leaves a link here instead of sending it twice.
  await keeper.store.write({ put });
  for (const { key, to, link } of sends) {
    // Not awaited, because it needs turns of its own and this round is still holding one.
    sendTab(keeper, key, to, link).catch((error: unknown) => {
      console.error("Layby couldn't send a link to another profile.", error);
    });
  }
  return true;
}

/** Opens links from other apps in the profile their rule names, and turns that on and off. */
export const linksFeature: Feature = {
  name: "links",
  round,
  answer(_keeper, message) {
    return message.do === "links" ? turn(message.on) : undefined;
  },
};
