import type { ReactNode } from "react";
import css from "./Button.module.css";

export function Button(props: {
  pressed?: boolean;
  icon?: ReactNode;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={css.button}
      aria-pressed={props.pressed}
      onClick={props.onClick}
    >
      {props.icon}
      {props.children}
    </button>
  );
}
