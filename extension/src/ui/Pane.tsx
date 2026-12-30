import type { ReactNode, Ref } from "react";
import css from "./Pane.module.css";

export function PaneHead(props: {
  title: string;
  ref?: Ref<HTMLHeadingElement>;
  buttons?: ReactNode;
}) {
  return (
    <div className={css.head}>
      <h2 ref={props.ref} className={css.title} tabIndex={-1}>
        {props.title}
      </h2>
      {props.buttons !== undefined && <div className={css.buttons}>{props.buttons}</div>}
    </div>
  );
}

export function Lead(props: { children: ReactNode }) {
  return <p className={css.lead}>{props.children}</p>;
}
