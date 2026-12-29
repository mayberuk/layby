import { showCard } from "../../chrome/card";
import { loadProfiles } from "../../chrome/session";
import type { LiveTab } from "../../chrome/tabs";
import { markTab } from "../../chrome/toolbar";
import type { Feature, Round } from "../../tabs/feature";
import type { Keeper } from "../../tabs/keeper";
import type { Card } from "../../tabs/messages";
import type { OpenTab } from "../../tabs/saved-tab";
import { answering } from "../../tabs/undo";
import { moveTo, press, type Question, withoutQuestion } from "./answers";
import { questionCard } from "./card-state";

/** A card that comes later than this would interrupt, so only the icon is marked. */
const SHOW_WITHIN = 60_000;

type Asking = OpenTab & { question: Question };

/** Questions whose card this run of the background code has sent to the page, or tried to. */
const tried = new Map<string, "showing" | "refused">();

const idOf = (key: string, { kind, at }: Question) => `${key} ${kind} ${at}`;

// Until its page starts, a new tab only has the address it was asked for.
const hasStarted = ({ url, pendingUrl }: LiveTab) => pendingUrl === undefined && url !== "";

/** Follows a page another profile sent to where it first leads, such as past a redirect. */
function landed(question: Question, url: string): Question {
  if (question.kind !== "moved" || question.asked !== undefined) return question;
  return { ...question, url, asked: question.url };
}

/** Only the mark is lost when this fails, and the next round sets it again. */
async function mark(tabId: number, on: boolean): Promise<void> {
  try {
    await markTab(tabId, on);
  } catch (error) {
    console.error("Layby couldn't mark its icon for one tab.", error);
  }
}

async function show(keeper: Keeper, tab: Asking, card: Card): Promise<void> {
  const { store } = keeper;
  const id = idOf(tab.key, tab.question);
  const isShown = await showCard(tab.tabId, card);
  if (!isShown) tried.set(id, "refused");
  await keeper.inTurn(async () => {
    const [latest] = await store.get([tab.key]);
    if (latest?.state !== "open" || !latest.question) return;
    if (idOf(latest.key, latest.question) !== id) return;
    await mark(tab.tabId, !isShown);
    if (!isShown) return;
    await store.write({ put: [{ ...latest, question: { ...latest.question, shown: true } }] });
  });
}

/** The other profiles, as they last were while the helper connects again. */
async function otherProfiles({ profiles }: Keeper) {
  const view = profiles?.view();
  return (view && view.helper !== "connecting" ? view : await loadProfiles()).others;
}

/** Drops questions whose page has gone, and puts the others on the page or marks the icon. */
async function round({ keeper, saved, live, settings, now: at }: Round): Promise<boolean> {
  const byId = new Map(live.map((tab) => [tab.tabId, tab]));
  const rules = new Set(settings.shared.rules.map(({ id }) => id));
  const put: OpenTab[] = [];
  const asking: Asking[] = [];
  for (const tab of saved) {
    const shown = byId.get(tab.tabId);
    if (!tab.question || !shown || !hasStarted(shown)) continue;
    const question = landed(tab.question, tab.url);
    const isUndone = question.kind === "rule-saved" && !rules.has(question.rule ?? "");
    if (question.url !== tab.url || isUndone) {
      await mark(tab.tabId, false);
      put.push(withoutQuestion(tab));
      continue;
    }
    if (question !== tab.question) put.push({ ...tab, question });
    // Nobody would see a card behind another tab, and it goes away by itself.
    if (question.shown || tab.sending || !shown.active || !shown.loaded) continue;
    asking.push({ ...tab, question });
  }
  if (put.length > 0) await keeper.store.write({ put });

  const others = asking.length > 0 ? await otherProfiles(keeper) : [];
  for (const tab of asking) {
    const id = idOf(tab.key, tab.question);
    const card = questionCard(tab, others);
    if (tried.get(id) === "showing") continue;
    if (!card || tried.has(id) || at - tab.question.at > SHOW_WITHIN) {
      // Without another profile there's nothing to ask, in the popup either.
      await mark(tab.tabId, card !== null);
      continue;
    }
    tried.set(id, "showing");
    // Not awaited, because a slow page would hold up everything else.
    show(keeper, tab, card).catch((error: unknown) => {
      console.error("Layby couldn't save that it asked about a link.", error);
    });
  }
  return put.length > 0;
}

/** Asks what the person wants with a link: on its page, or in the popup with a mark on the icon. */
export const questionsFeature: Feature = {
  name: "questions",
  listen: () => tried.clear(),
  round,
  direct(keeper, message) {
    if (message.do !== "card") return undefined;
    const { key, answer } = message;
    return typeof answer === "object"
      ? moveTo(keeper, key, answer.move)
      : keeper.inTurn(() => answering(() => press(keeper, key, answer)));
  },
};
