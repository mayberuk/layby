import { now } from "../../chrome/clock";
import { loadSettings, saveSettings } from "../../chrome/settings";
import { setTimer } from "../../chrome/timers";
import { sendTab } from "../../profiles/send-tab";
import type { Feature, Round } from "../../tabs/feature";
import type { Answer } from "../../tabs/messages";
import type { OpenTab } from "../../tabs/saved-tab";
import { decide, type Link, waitsForTitle } from "./decide";

const TIMER = "link-title";
/** Some pages never give a title. */
const TITLE_WITHIN = 10_000;

async function turn(linksOn: boolean): Promise<Answer> {
  await saveSettings({ ...(await loadSettings(now())), linksOn });
  return { ok: true, undo: null };
}

/** Decides once about each link from another app, and sends those that belong elsewhere. */
async function round(current: Round): Promise<boolean> {
  const { keeper, saved, live, settings, rules, now: at } = current;
  const view = keeper.profiles?.view();
  if (!settings.linksOn || !view || view.helper === "connecting") return false;
  // Not the saved ones, which keep the last page's title while Chrome gives none.
  const titles = new Map(live.map(({ tabId, title }) => [tabId, title]));
  const put: OpenTab[] = [];
  const sends: { key: string; to: string; url: string }[] = [];
  const waits: number[] = [];
  for (const { arrival, ...tab } of saved) {
    if (!arrival) continue;
    const link: Link = { ...tab, title: titles.get(tab.tabId) ?? "", asked: arrival.asked };
    const until = arrival.at + TITLE_WITHIN;
    if (view.helper === "here" && at < until && waitsForTitle(link, rules, settings.shared.rules)) {
      waits.push(until);
      continue;
    }
    put.push({ ...tab, fromApp: true });
    const to = decide(link, rules, view);
    if (to !== null) sends.push({ key: tab.key, to, url: tab.url });
  }
  if (waits.length > 0) await setTimer(TIMER, Math.min(...waits));
  if (put.length === 0) return false;

  // Before sending, so that a stop in between leaves a link here instead of sending it twice.
  await keeper.store.write({ put });
  for (const { key, to, url } of sends) {
    // Not awaited, because it needs turns of its own and this round is still holding one.
    sendTab(keeper, key, to, url).catch((error: unknown) => {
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
