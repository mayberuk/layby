import type { ReactNode } from "react";
import css from "./Chip.module.css";

/** A group's name on its colour. */
export function Chip(props: { color: string; children: ReactNode }) {
  return (
    <span className={css.chip} style={{ background: `var(--group-${props.color})` }}>
      {props.children}
    </span>
  );
}
