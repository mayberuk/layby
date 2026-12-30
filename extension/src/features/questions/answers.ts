import { applyEdit } from "@layby/shared";
import { dismissCard } from "../../chrome/card";
import { now } from "../../chrome/clock";
import { mainDocumentId } from "../../chrome/links";
import { openRules } from "../../chrome/pages";
import { loadSettings } from "../../chrome/settings";
import { openInFront } from "../../chrome/tabs";
import { markTab } from "../../chrome/toolbar";
import { type Sent, sendTab } from "../../profiles/send-tab";
import type { Keeper } from "../../tabs/keeper";
import type { Answer, CardAnswer, Problem } from "../../tabs/messages";
import type { OpenTab } from "../../tabs/saved-tab";
import { saveShared } from "../../tabs/shared";
import { undoFor } from "../../tabs/undo";
import { alwaysRule } from "./always-rule";

export type Question = NonNullable<OpenTab["question"]>;
type Pressed = Exclude<CardAnswer, { move: string }>;

const done: Answer = { ok: true, undo: null };
const refuse = (problem: Problem): Answer => ({ ok: false, problem });

/** The question each answer belongs to. A card can still be up after its question was answered. */
const ANSWERS = {
  always: "moved",
  once: "moved",
  "edit-rule": "rule-saved",
  "another-copy": "open-already",
} as const;

export const questionId = (key: string, { kind, at }: Question) => `${key} ${kind} ${at}`;

export function dismissQuestion(tab: OpenTab): void {
  if (tab.question) dismissCard(tab.tabId, questionId(tab.key, tab.question));
}

export function withoutQuestion(tab: OpenTab): OpenTab {
  const { question: _, ...rest } = tab;
  return rest;
}

/** Null once the question's page is gone, undefined while Chrome can't identify the current page. */
export async function currentQuestion(tab: OpenTab): Promise<Question | null | undefined> {
  const { question } = tab;
  if (!question) return null;
  // Until the reload is heard of, Chrome may still name a document that isn't the page's.
  if (question.unloaded) return question.url === tab.url ? undefined : null;
  const documentId = await mainDocumentId(tab.tabId);
  if (documentId === undefined) return undefined;
  if (question.documentId !== undefined && question.documentId !== documentId) return null;
  if (question.documentId === documentId && question.url === tab.url) return question;

  const current = { ...question, url: tab.url, documentId };
  if (question.kind === "wrong" || question.kind === "moved") {
    current.asked ??= question.url;
  }
  return current;
}

async function drop({ store }: Keeper, tab: OpenTab): Promise<Answer> {
  await markTab(tab.tabId, false);
  await store.write({ put: [withoutQuestion(tab)] });
  dismissQuestion(tab);
  return done;
}

async function always(keeper: Keeper, tab: OpenTab, question: Question): Promise<Answer> {
  const at = now();
  const { shared, profileId } = await loadSettings(at);
  if (profileId === undefined) return refuse("failed");
  // The same id each time, so that trying again after a stop can't make a second rule.
  const id = `${tab.key}:${question.at}`;
  const rule = alwaysRule(id, question.asked ?? question.url, profileId);
  const next = applyEdit(shared, { type: "save-rule", rule }, at);
  const undo = next === shared ? null : { ...undoFor([], at), shared };
  if (undo) await saveShared(keeper, next, undo, at);
  const saved: Question = {
    kind: "rule-saved",
    url: question.url,
    documentId: question.documentId,
    at,
    rule: id,
  };
  await keeper.store.write({ put: [{ ...tab, question: saved }] });
  dismissQuestion(tab);
  return { ok: true, undo: undo?.id ?? null };
}

async function openCopy(keeper: Keeper, tab: OpenTab, url: string): Promise<Answer> {
  await keeper.store.write({ put: [{ ...tab, askedForCopy: true, openingCopy: true }] });
  const tabId = await openInFront(url, tab);
  const { saved } = await keeper.sync();
  const put = saved.flatMap((each) => {
    if (each.key === tab.key) {
      return [{ ...withoutQuestion(each), askedForCopy: true, openingCopy: undefined }];
    }
    return each.tabId === tabId ? [{ ...each, askedForCopy: true, fromApp: true }] : [];
  });
  await keeper.store.write({ put });
  dismissQuestion(tab);
  await markTab(tab.tabId, false);
  return done;
}

/** Only inside `inTurn`. */
export async function press(keeper: Keeper, key: string, answer: Pressed): Promise<Answer> {
  const { saved } = await keeper.sync();
  const tab = saved.find((each) => each.key === key);
  if (answer === "gone") return tab?.question ? drop(keeper, tab) : done;
  if (!tab) return refuse("gone");
  const question = await currentQuestion(tab);
  if (question?.kind !== ANSWERS[answer]) return refuse("gone");
  switch (answer) {
    case "always":
      return always(keeper, tab, question);
    case "once":
      return drop(keeper, tab);
    case "another-copy":
      return openCopy(keeper, tab, question.url);
    case "edit-rule":
      if (question.rule === undefined) return refuse("gone");
      await openRules(new URLSearchParams({ rule: question.rule }).toString());
      return drop(keeper, tab);
  }
}

function problemOf(sent: Exclude<Sent, "moved">): Problem {
  return sent === "no-such-profile" || sent === "cannot-start" ? "no-answer" : sent;
}

/** The id of the undo, or null when it couldn't be saved. By then the tab has gone. */
async function saveUndo(keeper: Keeper, before: OpenTab): Promise<string | null> {
  const undo = undoFor([before], now());
  try {
    await keeper.inTurn(() => keeper.store.write({ undo }));
    return undo.id;
  } catch (error) {
    console.error("Layby couldn't save how to undo a move.", error);
    return null;
  }
}

/** Not inside `inTurn`, because the other profile can take a minute to answer. */
export async function moveTo(keeper: Keeper, key: string, to: string): Promise<Answer> {
  const { tab, question } = await keeper.inTurn(async () => {
    const tab = (await keeper.sync()).saved.find((each) => each.key === key);
    return { tab, question: tab && (await currentQuestion(tab)) };
  });
  if (!tab || question?.kind !== "wrong") return refuse("gone");
  const { url, asked = url } = question;
  const sent = await sendTab(keeper, key, to, { decided: url, asked }, "card");
  if (sent !== "moved") return refuse(problemOf(sent));
  return { ok: true, undo: await saveUndo(keeper, tab) };
}
