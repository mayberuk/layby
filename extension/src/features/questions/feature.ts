import { dismissCard, isPageLoaded, showCard } from "../../chrome/card";
import { loadProfiles } from "../../chrome/session";
import type { LiveTab } from "../../chrome/tabs";
import { markTab } from "../../chrome/toolbar";
import type { Feature, Round } from "../../tabs/feature";
import type { Keeper } from "../../tabs/keeper";
import type { Card } from "../../tabs/messages";
import type { OpenTab } from "../../tabs/saved-tab";
import { answering } from "../../tabs/undo";
import {
  currentQuestion,
  dismissQuestion,
  moveTo,
  press,
  type Question,
  questionId,
  withoutQuestion,
} from "./answers";
import { cantOpen, questionCard } from "./card-state";

/** A card that comes later than this would interrupt, so only the icon is marked. */
const SHOW_WITHIN = 60_000;

type Asking = OpenTab & { question: Question };

/** Questions whose card this run of the background code has sent to the page, or tried to. */
const tried = new Map<string, "showing" | "refused">();

// Until its page starts, a new tab only has the address it was asked for.
const hasStarted = ({ url, pendingUrl }: LiveTab) => pendingUrl === undefined && url !== "";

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
  const id = questionId(tab.key, tab.question);
  const isShown = await showCard(tab.tabId, id, card);
  if (!isShown) tried.set(id, "refused");
  await keeper.inTurn(async () => {
    const [latest] = await store.get([tab.key]);
    if (
      latest?.state !== "open" ||
      !latest.question ||
      questionId(latest.key, latest.question) !== id
    ) {
      if (isShown) dismissCard(tab.tabId, id);
      return;
    }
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

/** Whether "Wrong profile?" is still to be asked, and undefined until the page can tell. */
async function isWanted(tab: Asking, { keeper, settings, rules }: Round) {
  if (settings.ask === "never") return false;
  const { otherLink } = settings.shared;
  if (otherLink === undefined) return true;
  const { url, asked = url } = tab.question;
  const covering = (address: string) =>
    rules.settle({ url: address, title: tab.title }, ["link"]).profile;
  if (covering(url) !== null || covering(asked) !== null) return true;
  const isThere =
    otherLink === settings.profileId ||
    (await otherProfiles(keeper)).some(({ id }) => id === otherLink);
  if (!isThere) return true;
  // Other links have a home, so only a page this profile can't open is asked about.
  if (!(await isPageLoaded(tab.tabId))) return undefined;
  return cantOpen({ title: tab.title, status: null });
}

/** Drops questions whose page has gone, and puts the others on the page or marks the icon. */
async function round(given: Round): Promise<boolean> {
  const { keeper, saved, live, settings, now: at } = given;
  const byId = new Map(live.map((tab) => [tab.tabId, tab]));
  const rules = new Set(settings.shared.rules.map(({ id }) => id));
  const put: OpenTab[] = [];
  const dropped: OpenTab[] = [];
  const asking: Asking[] = [];
  for (const tab of saved) {
    const shown = byId.get(tab.tabId);
    if (!tab.question || !shown || !hasStarted(shown)) continue;
    if (!shown.loaded) {
      // Its card and icon mark went with the page, so both are due again.
      tried.delete(questionId(tab.key, tab.question));
      if (!tab.question.unloaded) {
        put.push({ ...tab, question: { ...tab.question, unloaded: true, shown: false } });
      }
      continue;
    }
    const question = await currentQuestion(tab);
    const isUndone = tab.question.kind === "rule-saved" && !rules.has(tab.question.rule ?? "");
    const wanted = question?.kind === "wrong" ? await isWanted({ ...tab, question }, given) : true;
    if (question === null || isUndone || wanted === false) {
      await mark(tab.tabId, false);
      dropped.push(tab);
      put.push(withoutQuestion(tab));
      continue;
    }
    if (!question || wanted === undefined) continue;
    if (question !== tab.question) put.push({ ...tab, question });
    // Nobody would see a card behind another tab, and it goes away by itself.
    if (question.shown || tab.sending || !shown.active || !shown.loaded) continue;
    asking.push({ ...tab, question });
  }
  if (put.length > 0) await keeper.store.write({ put });
  for (const tab of dropped) dismissQuestion(tab);

  const others = asking.length > 0 ? await otherProfiles(keeper) : [];
  for (const tab of asking) {
    const id = questionId(tab.key, tab.question);
    const card = questionCard(tab, others);
    if (tried.get(id) === "showing") continue;
    const isIconOnly = settings.ask === "icon" && tab.question.kind === "wrong";
    if (!card || isIconOnly || tried.has(id) || at - tab.question.at > SHOW_WITHIN) {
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
