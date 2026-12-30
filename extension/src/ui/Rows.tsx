import { type ReactNode, useId } from "react";
import css from "./Rows.module.css";

export function Rows(props: { children: ReactNode }) {
  return <ul className={css.rows}>{props.children}</ul>;
}

export function Row(props: {
  title: string;
  note?: ReactNode;
  /** Depends on the switch above it. */
  sub?: boolean;
  /** Given the title's id, for a control that the title names. */
  children?: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <li>
      <div className={props.sub ? `${css.row} ${css.sub}` : css.row}>
        <div className={css.what}>
          <span id={id}>{props.title}</span>
          {props.note !== undefined && <small>{props.note}</small>}
        </div>
        <div className={css.control}>{props.children?.(id)}</div>
      </div>
    </li>
  );
}

/** Where a setting applies, or what a row's state is. */
export function Scope(props: { children: ReactNode }) {
  return <span className={css.scope}>{props.children}</span>;
}

export function Ok(props: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className={css.ok}>
      {props.icon}
      {props.children}
    </span>
  );
}

export function LinkButton(props: { children: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className={css.link} onClick={props.onClick}>
      {props.children}
    </button>
  );
}

export const EVERY_PROFILE = "Same in every profile";
export const THIS_PROFILE = "Only in this profile";
