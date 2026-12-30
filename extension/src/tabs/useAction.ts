import type { Edit } from "@layby/shared";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ask } from "../chrome/messages";
import type { Answer, Ask, Problem } from "./messages";
import { watchUndo } from "./offer";

const PROBLEMS: Record<Problem, string> = {
  gone: "That tab is no longer there.",
  moved: "You’ve grouped that tab since, so it stays there.",
  dragging: "Chrome is busy while a tab is dragged. Try again.",
  "cannot-open": "Chrome won’t open this address.",
  "not-saved": "That couldn’t be saved, so nothing changed.",
  failed: "That didn’t work. Try again.",
  "no-helper": "Moving a tab needs Layby’s helper.",
  "no-answer": "The other profile didn’t answer. Try again.",
  refused: "The other profile can’t open this page.",
  "last-tab": "That’s your last open tab, so it stays.",
  changed: "The tab changed, so it stays here.",
};

function editDone(edit: Edit): string {
  switch (edit.type) {
    case "delete-rule":
      return "Rule deleted.";
    case "move-rule":
      return "Rule moved.";
    case "order":
    case "move-chip":
      return "Tab order saved.";
    case "limits":
      return "Time limits saved.";
    case "links-join":
      return "Links setting saved.";
    case "batch":
      return edit.edits.some(({ type }) => type === "delete-rule")
        ? "Rule deleted."
        : "Rule saved.";
    case "pin-site":
      return "This site is always pinned now.";
    case "switches":
    case "other-link":
    case "snooze-times":
      return "Saved.";
    case "restore":
      return "Rules and settings restored.";
    case "save-rule":
    case "rename-group":
      return "Rule saved.";
  }
}

type Extra = { label: string; onPress: () => void };
type Shown = { text: string; undo: string | null; extra?: Extra };

const failed: Answer = { ok: false, problem: "failed" };
// A Chrome call can hang for good, and every later press waits on this one.
const GIVE_UP_AFTER = 10_000;
// The helper gives a profile it has to start 60 seconds to answer.
const GIVE_UP_MOVING_AFTER = 70_000;

const isMoving = (message: Ask) =>
  message.do === "move" || (message.do === "card" && typeof message.answer === "object");

export function answerTo(message: Ask): Promise<Answer> {
  // A batch can take longer than an ordinary action even while each tab is closing normally.
  if (message.do === "close-waiting") return ask(message);
  return Promise.race([
    ask(message),
    new Promise<Answer>((resolve) =>
      setTimeout(resolve, isMoving(message) ? GIVE_UP_MOVING_AFTER : GIVE_UP_AFTER, failed),
    ),
  ]);
}

export function useAction() {
  const [shown, setShown] = useState<Shown | null>(null);
  /** The last action asked for, until it's answered. */
  const waiting = useRef<Promise<boolean> | null>(null);
  const offered = shown?.undo ?? null;

  useEffect(() => {
    if (offered === null) return;
    return watchUndo(offered, () => {
      // The answer being waited for says what to offer next.
      if (waiting.current) return;
      setShown((last) => (last?.undo === offered ? { ...last, undo: null } : last));
    });
  }, [offered]);

  async function send(
    message: () => Ask | Promise<Ask>,
    done: string,
    extra?: Extra,
  ): Promise<boolean> {
    let asked: Ask | null = null;
    const answer = await Promise.resolve()
      .then(message)
      .then((ready) => answerTo((asked = ready)))
      .catch(() => failed);
    let next: Shown | null = null;
    if (!answer.ok) {
      // A failed undo is kept by the background code, so it has to stay on offer.
      const sent = asked as Ask | null;
      const isFinal = answer.problem === "gone" || answer.problem === "moved";
      const retry = sent?.do === "undo" && !isFinal ? sent.id : null;
      next = { text: PROBLEMS[answer.problem], undo: retry };
    } else if (answer.undo !== null) {
      next = { text: answer.partial ? "Some tabs stayed open." : done, undo: answer.undo, extra };
    }
    // An edit that changed nothing leaves the last change's Undo on offer.
    const isUnchanged = answer.ok && answer.undo === null && (asked as Ask | null)?.do === "edit";
    // Rendered before returning, so that the caller can move the focus to Undo.
    flushSync(() => setShown((last) => (isUnchanged && last?.undo ? last : next)));
    return answer.ok;
  }

  function inTurn(
    message: () => Ask | Promise<Ask>,
    done: string,
    extra?: Extra,
  ): Promise<boolean> {
    const before = waiting.current;
    const mine = before
      ? before.then(() => send(message, done, extra))
      : send(message, done, extra);
    waiting.current = mine;
    // Registered before the caller's own handler, so the caller can ask for the next one at once.
    void mine.finally(() => {
      if (waiting.current === mine) waiting.current = null;
    });
    return mine;
  }

  /**
   * False when the action failed, or was dropped because another is still waiting. With `isSlow`,
   * later actions don't wait for this one.
   */
  const run = (
    message: () => Ask | Promise<Ask>,
    done: string,
    extra?: Extra,
    isSlow = false,
  ): Promise<boolean> =>
    waiting.current ? Promise.resolve(false) : (isSlow ? send : inTurn)(message, done, extra);

  /** Never dropped, unlike a repeated press, because it holds what the person typed or moved. */
  const edit = (change: Edit, done = editDone(change)) =>
    inTurn(() => ({ do: "edit", edit: change }), done);

  const say = (text: string, undo: string | null = null) => setShown({ text, undo });

  return { shown, run, edit, say, hide: () => setShown(null) };
}
