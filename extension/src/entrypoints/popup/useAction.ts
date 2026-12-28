import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ask } from "../../chrome/messages";
import type { Answer, Ask, Problem } from "../../tabs/messages";

const PROBLEMS: Record<Problem, string> = {
  gone: "That tab is no longer there.",
  dragging: "Chrome is busy while a tab is dragged. Try again.",
  "cannot-open": "Chrome won’t open this address.",
  "not-saved": "That couldn’t be saved, so nothing changed.",
  failed: "That didn’t work. Try again.",
};

const failed: Answer = { ok: false, problem: "failed" };
// A Chrome call can hang for good, and every later press waits on this one.
const GIVE_UP_AFTER = 10_000;

const answerTo = (message: Ask) =>
  Promise.race([
    ask(message),
    new Promise<Answer>((resolve) => setTimeout(resolve, GIVE_UP_AFTER, failed)),
  ]);

export function useAction() {
  const [shown, setShown] = useState<{ text: string; undo: string | null } | null>(null);
  const isWaiting = useRef(false);

  /** False when the action failed, or was dropped because another is still waiting. */
  async function run(message: () => Ask | Promise<Ask>, done: string): Promise<boolean> {
    if (isWaiting.current) return false;
    isWaiting.current = true;
    let asked: Ask | null = null;
    const answer = await Promise.resolve()
      .then(message)
      .then((ready) => answerTo((asked = ready)))
      .catch(() => failed);
    isWaiting.current = false;
    let next: typeof shown = null;
    if (!answer.ok) {
      // A failed undo is kept by the background code, so it has to stay on offer.
      const sent = asked as Ask | null;
      const retry = sent?.do === "undo" && answer.problem !== "gone" ? sent.id : null;
      next = { text: PROBLEMS[answer.problem], undo: retry };
    } else if (answer.undo !== null) next = { text: done, undo: answer.undo };
    // Rendered before returning, so that the caller can move the focus to Undo.
    flushSync(() => setShown(next));
    return answer.ok;
  }

  return { shown, run, hide: () => setShown(null) };
}
