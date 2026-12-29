import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import type { CardAnswer, Card, Problem } from "../../tabs/messages";
import { Button } from "../../ui/Button";
import { cardText, countdown } from "./card-state";
import css from "./LinkCard.module.css";

const PROBLEMS: Partial<Record<Problem, string>> = {
  "no-helper": "Moving a tab needs Layby’s helper.",
  "no-answer": "The other profile didn’t answer. Try again.",
  refused: "The other profile can’t open this page.",
};

export function LinkCard(props: {
  card: Card;
  /** False in the popup, where the question waits. */
  counting?: boolean;
  onAnswer: (answer: CardAnswer) => Promise<Problem | null>;
}) {
  const { card, counting = true } = props;
  const counts = counting && !(card.kind === "wrong" && card.stays);
  const [to, setTo] = useState(card.kind === "wrong" ? card.to : "");
  const [isBusy, setBusy] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const clock = useRef<ReturnType<typeof countdown>>(null);
  const titleId = useId();
  const { title, line } = cardText(card);

  async function answer(value: CardAnswer): Promise<void> {
    if (value === "gone") {
      clock.current?.stop();
      setDismissed(true);
      await props.onAnswer(value);
      return;
    }
    if (isBusy) return;
    clock.current?.hold("answer", true);
    setBusy(true);
    setProblem(null);
    setProblem(await props.onAnswer(value));
    setBusy(false);
    clock.current?.hold("answer", false);
  }

  const expire = useEffectEvent(() => void answer("gone"));
  useEffect(() => {
    if (!counts) return;
    const running = countdown(() => expire());
    clock.current = running;
    return () => running.stop();
  }, [counts]);

  if (dismissed) return null;

  const press = (value: CardAnswer, label: string, main = false) => (
    // Not disabled while busy: Chrome would move the focus out of the card.
    <Button main={main} onClick={() => void answer(value)}>
      {label}
    </Button>
  );

  return (
    <section
      className={counting ? css.card : `${css.card} ${css.still}`}
      aria-labelledby={titleId}
      aria-busy={isBusy}
      onPointerEnter={() => clock.current?.hold("pointer", true)}
      onPointerLeave={() => clock.current?.hold("pointer", false)}
      onFocus={() => clock.current?.hold("focus", true)}
      onBlur={({ currentTarget, relatedTarget }) => {
        // When only the window loses focus, the control in the card keeps it.
        const { activeElement } = currentTarget.getRootNode() as Document;
        if (currentTarget.contains(relatedTarget) || currentTarget.contains(activeElement)) return;
        clock.current?.hold("focus", false);
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        void answer("gone");
      }}
    >
      <div role={counting ? "status" : undefined}>
        <h2 id={titleId} className={css.title}>
          {title}
        </h2>
        <p className={css.line}>{line}</p>
      </div>
      <div className={css.actions}>
        {card.kind === "wrong" && (
          <>
            <select
              className={css.select}
              aria-label="Profile"
              value={to}
              onChange={(event) => setTo(event.target.value)}
            >
              {card.others.map((other) => (
                <option key={other.id} value={other.id}>
                  {other.name}
                </option>
              ))}
            </select>
            {press({ move: to }, "Move", true)}
          </>
        )}
        {card.kind === "moved" && (
          <>
            {press("always", "Always", true)}
            {press("once", "Just this once")}
          </>
        )}
        {card.kind === "rule-saved" && press("edit-rule", "Edit rule")}
        {card.kind === "open-already" && press("another-copy", "Open another copy")}
      </div>
      {problem && (
        <p className={css.problem} role="alert">
          {PROBLEMS[problem] ?? "That didn’t work. Try again."}
        </p>
      )}
      {counts && (
        <i
          className={css.tick}
          style={isBusy ? { animationPlayState: "paused" } : undefined}
          aria-hidden="true"
        />
      )}
    </section>
  );
}
