import { sayTime, SQUARES, squares } from "@layby/shared";
import { ArrowLeft } from "lucide-react";
import { Fragment, type KeyboardEvent, useState } from "react";
import { useSettings } from "../../tabs/useSettings";
import { Button } from "../../ui/Button";
import { type Choice, chosenTime, firstChoice, pressed, typed } from "./choice";
import css from "./SnoozeView.module.css";

const PROMPT = "Snooze until when? Try fri 2pm";

const STEPS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -SQUARES.days,
  ArrowDown: SQUARES.days,
};

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function SnoozeView(props: {
  title: string;
  icon: string;
  now: Date;
  onBack: () => void;
  onSnooze: (until: number) => void;
}) {
  const { now } = props;
  const settings = useSettings();
  const times = settings.status === "ready" ? settings.settings.shared.snooze : undefined;
  // Null until the person chooses, so the first square follows the times once they're read.
  const [picked, setChoice] = useState<Choice | null>(null);
  const choice = picked ?? firstChoice(now, times);
  // A time, not a place in the grid: the grid moves on a day once today's last time passes.
  const [focused, setFocused] = useState<number | null>(null);
  const time = chosenTime(choice, now, times);
  const grid = squares(now, times);
  const chosen = grid.findIndex((square) => square.at.getTime() === time?.getTime());
  // The one square that Tab reaches. A past one can't take the focus.
  const stop = [
    grid.findIndex((square) => square.at.getTime() === focused),
    chosen,
    grid.findIndex((square) => !square.past),
  ].find((index) => grid[index]?.past === false);

  // Keys used here stop here, so the popup around this view doesn't act on them as well.
  function claim(event: KeyboardEvent) {
    event.preventDefault();
    event.stopPropagation();
  }

  function onArrow(event: KeyboardEvent<HTMLDivElement>) {
    const by = STEPS[event.key];
    if (by === undefined) return;
    claim(event);
    const buttons = [...event.currentTarget.querySelectorAll("button")];
    const from = buttons.indexOf(event.target as HTMLButtonElement);
    const to = from + by;
    const leavesRow =
      Math.abs(by) === 1 && Math.floor(to / SQUARES.days) !== Math.floor(from / SQUARES.days);
    if (!leavesRow) buttons[to]?.focus();
  }

  return (
    <div
      className={css.view}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        claim(event);
        props.onBack();
      }}
    >
      <div className={css.head}>
        <button
          type="button"
          className={css.back}
          aria-label="Back to tabs"
          title="Back to tabs"
          onClick={props.onBack}
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <input
          autoFocus
          type="text"
          value={"text" in choice ? choice.text : ""}
          placeholder={PROMPT}
          aria-label={PROMPT}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            setFocused(null);
            setChoice(typed(event.target.value));
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            claim(event);
            if (time) props.onSnooze(time.getTime());
          }}
        />
      </div>
      <div className={css.body}>
        <p className={css.tab}>
          <img className={css.icon} src={props.icon} alt="" width={16} height={16} />
          <span className={css.title} title={props.title}>
            {props.title}
          </span>
        </p>
        <div className={css.grid} role="group" aria-label="Day and time" onKeyDown={onArrow}>
          <span />
          {grid.slice(0, SQUARES.days).map((square) => (
            <span key={square.day}>{square.at.toLocaleDateString("en", { weekday: "short" })}</span>
          ))}
          {grid
            .filter((square) => square.day === 0)
            .map(({ hour }, row) => (
              <Fragment key={hour}>
                <span>
                  {hour % 12 || 12} {hour < 12 ? "am" : "pm"}
                </span>
                {grid.slice(row * SQUARES.days, (row + 1) * SQUARES.days).map((square) => {
                  const index = row * SQUARES.days + square.day;
                  return (
                    <button
                      key={square.at.getTime()}
                      type="button"
                      className={css.square}
                      aria-label={capitalised(sayTime(square.at, now))}
                      aria-pressed={index === chosen}
                      disabled={square.past}
                      tabIndex={index === stop ? 0 : -1}
                      onFocus={() => setFocused(square.at.getTime())}
                      onClick={() => setChoice(pressed(square.at))}
                    />
                  );
                })}
              </Fragment>
            ))}
        </div>
        {time ? (
          <Button main wide onClick={() => props.onSnooze(time.getTime())}>
            Snooze until {sayTime(time, now)}
          </Button>
        ) : (
          <p className={css.examples}>Try “fri 2pm”, “tomorrow” or “in 3 hours”.</p>
        )}
      </div>
    </div>
  );
}
