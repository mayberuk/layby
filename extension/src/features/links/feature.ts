import { now } from "../../chrome/clock";
import { type ProfilesView, startedAt } from "../../chrome/session";
import { loadSettings, saveSettings } from "../../chrome/settings";
import { goToTab, type LiveTab, type Refusal, refusal } from "../../chrome/tabs";
import { soon } from "../../chrome/timers";
import { type DecidedLink, sendTab } from "../../profiles/send-tab";
import { closeTabs } from "../../tabs/close";
import type { Feature, Round } from "../../tabs/feature";
import type { Keeper } from "../../tabs/keeper";
import type { Answer } from "../../tabs/messages";
import type { ClosedTab, OpenTab } from "../../tabs/saved-tab";
import { decide, lastSentTo } from "./decide";

/** Chrome opens its start pages in this time, and they look the same as links from other apps. */
const STARTING_FOR = 10_000;

async function turn(linksOn: boolean): Promise<Answer> {
  await saveSettings({ ...(await loadSettings(now())), linksOn });
  return { ok: true, undo: null };
}

// Chrome keeps the old address until the new page starts.
const isStaying = ({ url, pendingUrl }: LiveTab) => (pendingUrl ?? url) === url;

/** Goes to the tab that already shows a link's page, and closes the link's own. */
async function goToOpen(
  keeper: Keeper,
  link: OpenTab,
  other: OpenTab,
  closedUrl: string | undefined,
): Promise<void> {
  const { store } = keeper;
  try {
    await goToTab(other.tabId);
  } catch (error) {
    // The round that follows its closing decides about the link again.
    if (refusal(error) === "gone") return;
    throw error;
  }
  let isThere = true;
  let refused: Refusal | null = null;
  const leaving = { to: "closed", why: { kind: "duplicate", closedUrl }, closedAt: now() } as const;
  await closeTabs(
    keeper,
    [{ key: link.key, leaving }],
    (_, shown, all) => {
      isThere = all.some(
        (tab) => tab.tabId === other.tabId && tab.url === other.url && isStaying(tab),
      );
      return isThere && shown.url === link.url && isStaying(shown);
    },
    (_, why) => {
      refused = why;
    },
  );
  if (!isThere) return;
  if (refused === "dragging") {
    soon("after-drag");
    return;
  }
  // Still open, it was refused, asks "Leave site?" or is on its way to another page. Another try
  // would take the person back to the other tab, and could close a page they went to themselves.
  const [tab] = await store.get([link.key]);
  if (tab?.state === "open") await store.write({ put: [{ ...tab, arrival: undefined }] });
}

type Plan = {
  put: OpenTab[];
  sends: { key: string; to: string; link: DecidedLink }[];
  goes: { link: OpenTab; other: OpenTab; closedUrl?: string }[];
};

/** What becomes of each link that has arrived, oldest first. `closed` is newest first. */
function plan(round: Round, view: ProfilesView, closed: ClosedTab[], started: number): Plan {
  const { saved, live, settings, rules, now: at } = round;
  const staying = new Set(live.filter(isStaying).map(({ tabId }) => tabId));
  const latest = new Map(saved.map((tab) => [tab.key, tab]));
  const sends: Plan["sends"] = [];
  const goes: Plan["goes"] = [];
  const mayGoTo = (tab: OpenTab) =>
    staying.has(tab.tabId) &&
    !tab.arrival &&
    !tab.sending &&
    !tab.leaving &&
    sends.every(({ key }) => key !== tab.key);

  const arrived = saved
    .flatMap(({ arrival, ...tab }) => (arrival ? [{ tab, arrival }] : []))
    .toSorted((a, b) => a.arrival.at - b.arrival.at);
  for (const { tab, arrival } of arrived) {
    const { asked } = arrival;
    const isStarting = arrival.at - started < STARTING_FOR;
    const decided: OpenTab = { ...tab, fromApp: true };
    const fate = decide(
      { ...tab, asked },
      {
        rules,
        view,
        me: settings.profileId,
        open: [...latest.values()].filter((each) => each.key !== tab.key && mayGoTo(each)),
        lastSent: lastSentTo(tab.url, closed, view.others),
        isStarting,
        otherLink: settings.shared.otherLink ?? undefined,
        asks: settings.ask !== "never",
      },
    );
    const other = fate.do === "go" ? latest.get(fate.key) : undefined;
    if (fate.do === "go" && other) {
      // It keeps its arrival until it closes, so that a stop in between decides about it again.
      const link = { ...decided, arrival };
      latest.set(tab.key, link);
      goes.push({ link, other, closedUrl: fate.closedUrl });
      // A second click on a link mustn't take away the question the first one raised.
      if (isStarting || other.question?.kind === "wrong") continue;
      const question = { kind: "open-already", url: other.url, at } as const;
      latest.set(other.key, { ...other, question });
      continue;
    }
    if (fate.do === "ask") {
      decided.question = { kind: "wrong", url: tab.url, asked, at, to: fate.to };
    }
    if (fate.do === "send") {
      sends.push({ key: tab.key, to: fate.to, link: { decided: tab.url, asked } });
    }
    latest.set(tab.key, decided);
  }
  const before = new Set(saved);
  return { put: [...latest.values()].filter((tab) => !before.has(tab)), sends, goes };
}

/** Decides about each link from another app: sends it, goes to its open tab, asks or leaves it. */
async function round(given: Round): Promise<boolean> {
  const { keeper, saved, settings, now: at } = given;
  // In every round, because the first one after Chrome starts notes the time.
  const started = await startedAt(at);
  const view = keeper.profiles?.view();
  if (!settings.linksOn || !view || view.helper === "connecting") return false;
  if (!saved.some((tab) => tab.arrival)) return false;
  const closed = view.others.length > 0 ? await keeper.store.closed() : [];
  const { put, sends, goes } = plan(given, view, closed, started);

  // Before sending, so that a stop in between leaves a link here instead of sending it twice.
  await keeper.store.write({ put });
  for (const { key, to, link } of sends) {
    // Not awaited, because it needs turns of its own and this round is still holding one.
    sendTab(keeper, key, to, link).catch((error: unknown) => {
      console.error("Layby couldn't send a link to another profile.", error);
    });
  }
  for (const { link, other, closedUrl } of goes) await goToOpen(keeper, link, other, closedUrl);
  return true;
}

/** Opens links from other apps where they belong, and turns that on and off. */
export const linksFeature: Feature = {
  name: "links",
  round,
  answer(_keeper, message) {
    return message.do === "links" ? turn(message.on) : undefined;
  },
};
