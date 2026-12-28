import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import css from "./TabRow.module.css";

const STEP = 100;
const NEAR = "200px";

export function RowList<T>(props: {
  rows: readonly T[];
  keyOf: (row: T) => string;
  render: (row: T) => ReactNode;
}) {
  const [shown, setShown] = useState(STEP);
  const end = useRef<HTMLLIElement>(null);
  const more = props.rows.length > shown;

  // Watches afresh after each step: an observer stays silent while the end remains near.
  useEffect(() => {
    if (!more || !end.current) return;
    const watcher = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        watcher.disconnect();
        setShown(shown + STEP);
      },
      // rootMargin alone does nothing inside a scrolling box, which is where the popup's lists are.
      { rootMargin: NEAR, scrollMargin: NEAR },
    );
    watcher.observe(end.current);
    return () => watcher.disconnect();
  }, [more, shown]);

  return (
    <ul className={css.list}>
      {props.rows.slice(0, shown).map((row) => (
        <Fragment key={props.keyOf(row)}>{props.render(row)}</Fragment>
      ))}
      {more && <li ref={end} aria-hidden="true" />}
    </ul>
  );
}
