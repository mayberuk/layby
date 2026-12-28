import css from "./Message.module.css";

export function Message(props: { text: string; onUndo?: () => void }) {
  return (
    <div role="status" className={css.message}>
      <span className={css.text}>{props.text}</span>
      {props.onUndo && (
        <button type="button" className={css.undo} onClick={props.onUndo}>
          Undo
        </button>
      )}
    </div>
  );
}
