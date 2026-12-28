import css from "./TextInput.module.css";

export function TextInput(props: {
  label: string;
  value: string;
  placeholder?: string;
  /** For patterns, where every character counts. */
  code?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <input
      type="text"
      className={props.code ? `${css.input} ${css.code}` : css.input}
      aria-label={props.label}
      value={props.value}
      placeholder={props.placeholder}
      autoComplete="off"
      spellCheck={false}
      onChange={(event) => props.onChange(event.target.value)}
    />
  );
}
