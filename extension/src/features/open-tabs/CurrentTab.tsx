import { shownAddress } from "@layby/shared";
import { AlarmClock, ArrowRightLeft, Pin, TimerOff } from "lucide-react";
import { faviconUrl } from "../../chrome/favicon";
import type { Card } from "../../tabs/messages";
import type { OpenTab } from "../../tabs/saved-tab";
import { Button } from "../../ui/Button";
import css from "./CurrentTab.module.css";

export function CurrentTab(props: {
  tab: OpenTab;
  /** Its group and when it closes. */
  line: string;
  hasRule: boolean;
  /** The question showing above, whose card has buttons of its own. */
  asked?: Card["kind"];
  onRule: () => void;
  onSnooze: () => void;
  onKeep: () => void;
  onPin: () => void;
  onMove: () => void;
}) {
  const { tab, line } = props;
  const title = tab.title || shownAddress(tab.url);
  return (
    <section className={css.now} aria-label="Current tab">
      <div className={css.id}>
        <img className={css.icon} src={faviconUrl(tab.url)} alt="" width={16} height={16} />
        <div className={css.text}>
          <p className={css.title} title={title}>
            {title}
          </p>
          <div className={css.under}>
            <p className={css.detail} title={line}>
              {line}
            </p>
            <button type="button" className={css.rule} onClick={props.onRule}>
              {props.hasRule ? "Edit rule" : "Make a rule"}
            </button>
          </div>
        </div>
      </div>
      <div className={css.actions}>
        <Button
          main={props.asked !== "wrong" && props.asked !== "moved"}
          icon={<AlarmClock size={16} aria-hidden="true" />}
          onClick={props.onSnooze}
        >
          Snooze
        </Button>
        <Button
          pressed={tab.kept}
          disabled={tab.pinned}
          icon={<TimerOff size={16} aria-hidden="true" />}
          onClick={props.onKeep}
        >
          {tab.kept ? "Kept" : "Keep"}
        </Button>
        <Button
          pressed={tab.pinned}
          icon={<Pin size={16} aria-hidden="true" />}
          onClick={props.onPin}
        >
          {tab.pinned ? "Pinned" : "Pin"}
        </Button>
        {props.asked !== "wrong" && (
          <Button icon={<ArrowRightLeft size={16} aria-hidden="true" />} onClick={props.onMove}>
            Move
          </Button>
        )}
      </div>
    </section>
  );
}
