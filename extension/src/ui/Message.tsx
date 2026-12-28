import css from "./Message.module.css";

export function Message(props: {
  text: string;
  /** One more thing to do about what the message says. It sits before Undo. */
  extra?: { label: string; onPress: () => void };
  onUndo?: () => void;
}) {
  return (
    <div role="status" className={css.message}>
      <span className={css.text}>{props.text}</span>
      {props.extra && (
        <button type="button" className={css.action} onClick={props.extra.onPress}>
          {props.extra.label}
        </button>
      )}
      {props.onUndo && (
        <button type="button" className={css.action} onClick={props.onUndo}>
          Undo
        </button>
      )}
    </div>
  );
}
