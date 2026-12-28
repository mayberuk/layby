import { type ReactNode, useId } from "react";
import css from "./Section.module.css";

export function Section(props: {
  title: string;
  note?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={css.section} aria-labelledby={id}>
      <div className={css.head}>
        <h2 id={id} className={css.title}>
          {props.title}
        </h2>
        {props.action}
      </div>
      {props.note !== undefined && <p className={css.note}>{props.note}</p>}
      {props.children}
    </section>
  );
}
