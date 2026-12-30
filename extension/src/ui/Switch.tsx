import css from "./Switch.module.css";

export function Switch(props: {
  labelledBy: string;
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={props.on}
      aria-labelledby={props.labelledBy}
      className={css.switch}
      onClick={() => props.onChange(!props.on)}
    >
      <span />
    </button>
  );
}
