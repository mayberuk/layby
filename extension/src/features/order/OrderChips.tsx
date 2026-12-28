import type { RuleGroup } from "@layby/shared";
import { GripVertical, Pin } from "lucide-react";
import { type CSSProperties, type KeyboardEvent, useLayoutEffect, useRef, useState } from "react";
import css from "./OrderChips.module.css";
import { reorder } from "./reorder";

type Entry = { id: string; name: string; color: string | null };

export function OrderChips(props: {
  order: string[];
  groups: RuleGroup[];
  /** The chip goes before the other one, or last for null. */
  onMove: (id: string, before: string | null) => void;
}) {
  const { order } = props;
  const chips = order.flatMap((id): Entry[] => {
    if (id === "other") return [{ id, name: "Other tabs", color: null }];
    if (id === "dormant") return [{ id, name: "Dormant", color: "grey" }];
    const group = props.groups.find((one) => one.id === id);
    return group ? [{ id, name: group.name, color: group.color }] : [];
  });
  const held = useRef<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [moved, setMoved] = useState<{ id: string; from: number } | null>(null);
  const refocus = useRef<HTMLButtonElement | null>(null);

  const placeOf = (id: string) => chips.findIndex((chip) => chip.id === id);
  const label = (chip: Entry, at: number) => `${chip.name}, ${at + 1} of ${chips.length}`;
  // Silent until the new order arrives, so the old place is never read out.
  const at = moved ? placeOf(moved.id) : -1;
  const said = chips[at] && at !== moved?.from ? label(chips[at], at) : "";

  // Reordering can move the focused chip's element, which drops the focus.
  const arranged = order.join();
  useLayoutEffect(() => {
    refocus.current?.focus();
    refocus.current = null;
  }, [arranged]);

  function move(id: string, onto: string) {
    const next = reorder(order, id, order.indexOf(onto));
    if (next === order) return false;
    setMoved({ id, from: placeOf(id) });
    props.onMove(id, next[next.indexOf(id) + 1] ?? null);
    return true;
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, id: string) {
    const by = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    // Alt with an arrow goes back and forward in the browser.
    if (by === 0 || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const neighbour = chips[placeOf(id) + by];
    if (neighbour && move(id, neighbour.id)) refocus.current = event.currentTarget;
  }

  function letGo() {
    held.current = null;
    setOver(null);
  }

  return (
    <div className={css.chips}>
      <span className={css.pinned}>
        <Pin size={16} aria-hidden="true" />
        Pinned
      </span>
      {chips.map((chip, index) => (
        <button
          key={chip.id}
          type="button"
          className={over === chip.id ? `${css.chip} ${css.over}` : css.chip}
          aria-label={label(chip, index)}
          title={chip.name}
          draggable
          onKeyDown={(event) => onKeyDown(event, chip.id)}
          onBlur={() => (refocus.current = null)}
          onDragStart={(event) => {
            held.current = chip.id;
            event.dataTransfer.setData("text/plain", chip.name);
          }}
          onDragOver={(event) => {
            // Anything dragged in from elsewhere is left to the browser.
            if (held.current === null) return;
            event.preventDefault();
            setOver(held.current === chip.id ? null : chip.id);
          }}
          onDrop={(event) => {
            if (held.current === null) return;
            event.preventDefault();
            move(held.current, chip.id);
            letGo();
          }}
          onDragEnd={letGo}
        >
          <GripVertical size={16} aria-hidden="true" />
          <span
            className={chip.color ? `${css.name} ${css.group}` : css.name}
            style={
              chip.color
                ? ({ "--group": `var(--group-${chip.color})` } as CSSProperties)
                : undefined
            }
          >
            {chip.name}
          </span>
        </button>
      ))}
      <span className={css.said} aria-live="polite">
        {said}
      </span>
    </div>
  );
}
