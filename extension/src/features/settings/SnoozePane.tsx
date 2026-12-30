import {
  firstSquare,
  parseSnooze,
  type SnoozeTimes,
  SNOOZE_TIMES,
  SQUARES,
  squares,
} from "@layby/shared";
import { Fragment } from "react";
import { Lead, PaneHead } from "../../ui/Pane";
import { EVERY_PROFILE, Row, Rows, Scope } from "../../ui/Rows";
import { Section } from "../../ui/Section";
import { Select } from "../../ui/Select";
import css from "./Settings.module.css";

const clock = (hour: number) => `${hour % 12 || 12}:00 ${hour < 12 ? "am" : "pm"}`;
const hours = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => ({
    value: String(from + at),
    text: clock(from + at),
  }));

const TIMES = [
  { name: "morning", title: "Morning", options: hours(5, 11) },
  { name: "afternoon", title: "Afternoon", options: hours(12, 16) },
  { name: "evening", title: "Evening", options: hours(17, 21) },
  { name: "tonight", title: "“Tonight” means", options: hours(18, 23) },
] as const;

const weekday = (date: Date, style: "short" | "long") =>
  date.toLocaleDateString("en", { weekday: style });

export function SnoozePane(props: {
  times: SnoozeTimes | undefined;
  now: Date;
  onChange: (name: keyof SnoozeTimes, hour: number, said: string) => void;
}) {
  const { now } = props;
  const times = props.times ?? SNOOZE_TIMES;
  const grid = squares(now, times);
  const first = firstSquare(now, times).getTime();
  const tomorrow = parseSnooze("tomorrow", now, times)!;
  const friday = parseSnooze("fri", now, times)!;

  return (
    <>
      <PaneHead title="Snooze" />
      <Lead>The times in the snooze grid, and what the words you type mean.</Lead>
      <Section title="Times" action={<Scope>{EVERY_PROFILE}</Scope>}>
        <Rows>
          {TIMES.map(({ name, title, options }) => (
            <Row key={name} title={title}>
              {() => (
                <Select
                  label={title}
                  value={String(times[name])}
                  options={[...options]}
                  onChange={(value) =>
                    props.onChange(name, Number(value), `Saved. ${clock(Number(value))}.`)
                  }
                />
              )}
            </Row>
          ))}
        </Rows>
      </Section>
      <Section title="How the grid will look">
        <div className={css.grid} aria-hidden="true">
          <span />
          {grid.slice(0, SQUARES.days).map((square) => (
            <span key={square.day}>{weekday(square.at, "short")}</span>
          ))}
          {grid
            .filter((square) => square.day === 0)
            .map(({ hour }, row) => (
              <Fragment key={row}>
                <span>{clock(hour)}</span>
                {grid.slice(row * SQUARES.days, (row + 1) * SQUARES.days).map((square) => (
                  <i
                    key={square.day}
                    data-first={square.at.getTime() === first ? "" : undefined}
                    data-past={square.past ? "" : undefined}
                  />
                ))}
              </Fragment>
            ))}
        </div>
        <p className={css.means}>
          <span>
            <b>tomorrow</b> {weekday(tomorrow, "long")}, {clock(times.morning)}
          </span>
          <span>
            <b>fri</b> {weekday(friday, "long")}, {clock(times.morning)}
          </span>
          <span>
            <b>tonight</b> today, {clock(times.tonight)}
          </span>
        </p>
      </Section>
    </>
  );
}
