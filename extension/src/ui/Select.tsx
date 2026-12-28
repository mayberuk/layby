import { Select as Base } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import css from "./Select.module.css";

function Dot(props: { color: string | undefined }) {
  if (props.color === undefined) return null;
  return (
    <span
      className={css.dot}
      style={{ background: `var(--group-${props.color})` }}
      aria-hidden="true"
    />
  );
}

export function Select<T extends string>(props: {
  label: string;
  value: T | null;
  placeholder?: string;
  options: { value: T; text: string; color?: string }[];
  onChange: (value: T) => void;
  /** Muted text, for a dropdown that adds something rather than showing a choice. */
  quiet?: boolean;
}) {
  const chosen = props.options.find((option) => option.value === props.value);
  return (
    <Base.Root
      items={props.options.map((option) => ({ value: option.value, label: option.text }))}
      value={props.value}
      onValueChange={(value) => {
        if (value !== null) props.onChange(value);
      }}
    >
      <Base.Trigger
        className={props.quiet ? `${css.trigger} ${css.quiet}` : css.trigger}
        aria-label={props.label}
      >
        <Dot color={chosen?.color} />
        <Base.Value className={css.value} placeholder={props.placeholder} />
        <Base.Icon className={css.arrow}>
          <ChevronDown size={16} aria-hidden="true" />
        </Base.Icon>
      </Base.Trigger>
      <Base.Portal>
        <Base.Positioner className={css.positioner} alignItemWithTrigger={false} sideOffset={4}>
          <Base.Popup className={css.popup}>
            <Base.List>
              {props.options.map((option) => (
                <Base.Item key={option.value} value={option.value} className={css.item}>
                  <Dot color={option.color} />
                  <Base.ItemText className={css.text}>{option.text}</Base.ItemText>
                  <Base.ItemIndicator className={css.tick}>
                    <Check size={16} aria-hidden="true" />
                  </Base.ItemIndicator>
                </Base.Item>
              ))}
            </Base.List>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
