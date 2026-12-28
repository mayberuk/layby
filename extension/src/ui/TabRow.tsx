import { X } from "lucide-react";
import type { ReactNode } from "react";
import css from "./TabRow.module.css";

export function TabRow(props: {
  icon: string;
  title: ReactNode;
  titleText: string;
  detail?: ReactNode;
  value: ReactNode;
  action?: boolean;
  onOpen?: () => void;
  onRemove?: () => void;
}) {
  const content = (
    <>
      <img className={css.icon} src={props.icon} alt="" width={16} height={16} />
      <span className={css.text}>
        <span className={css.title}>{props.title}</span>
        {props.detail !== undefined && <small className={css.detail}>{props.detail}</small>}
      </span>
      <span className={props.action ? css.action : css.value}>{props.value}</span>
    </>
  );
  return (
    <li className={css.row}>
      {props.onOpen ? (
        <button
          type="button"
          className={css.hit}
          title={props.titleText}
          data-row
          onClick={props.onOpen}
        >
          {content}
        </button>
      ) : (
        <div className={css.hit} title={props.titleText}>
          {content}
        </div>
      )}
      {props.onRemove && (
        <button
          type="button"
          className={css.remove}
          aria-label={`Remove ${props.titleText} from this list`}
          title="Remove from this list"
          onClick={props.onRemove}
        >
          <X size={16} aria-hidden="true" />
        </button>
      )}
    </li>
  );
}
