import { type ReactNode, useEffect, useState } from "react";
import { Button } from "./Button";
import css from "./CommandBox.module.css";

// With nothing to connect to, the answer comes back too fast for "Looking" to be seen or read out.
const LOOKING_FOR = 500;

/** A command to paste in Terminal, with a way to look again. */
export function CommandBox(props: {
  title: string;
  text?: string;
  command: string;
  after: string;
  onRetry: () => void;
  /** Buttons after "Try again". */
  children?: ReactNode;
  "data-helper"?: string;
}) {
  const [copied, setCopied] = useState("Copy");
  const [isLooking, setLooking] = useState(false);

  useEffect(() => {
    if (!isLooking) return;
    const timer = setTimeout(() => setLooking(false), LOOKING_FOR);
    return () => clearTimeout(timer);
  }, [isLooking]);

  return (
    <div className={css.box} data-helper={props["data-helper"]}>
      <h3>{props.title}</h3>
      {props.text && <p>{props.text}</p>}
      <div className={css.command}>
        <code>{props.command}</code>
        <Button
          main
          onClick={() =>
            void navigator.clipboard.writeText(props.command).then(
              () => setCopied("Copied"),
              () => setCopied("Couldn’t copy"),
            )
          }
        >
          <span aria-live="polite">{copied}</span>
        </Button>
      </div>
      <div className={css.after}>
        <small>{props.after}</small>
        <span className={css.actions}>
          {/* Not disabled while it looks, which would drop the focus. */}
          <Button
            onClick={() => {
              if (isLooking) return;
              setLooking(true);
              props.onRetry();
            }}
          >
            {isLooking ? "Looking…" : "Try again"}
          </Button>
          {props.children}
        </span>
      </div>
    </div>
  );
}
