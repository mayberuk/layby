import type { ReactNode } from "react";
import css from "./Button.module.css";

export function Button(props: {
  pressed?: boolean;
  /** The lime button for the one primary action. */
  main?: boolean;
  disabled?: boolean;
  /** Fills the row, with space above. */
  wide?: boolean;
  icon?: ReactNode;
  children: ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={[css.button, props.main && css.main, props.wide && css.wide]
        .filter(Boolean)
        .join(" ")}
      aria-pressed={props.pressed}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.icon}
      {props.children}
    </button>
  );
}
