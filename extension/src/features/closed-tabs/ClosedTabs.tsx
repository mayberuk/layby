import { ArrowLeft } from "lucide-react";
import { useRef } from "react";
import { faviconUrl } from "../../chrome/favicon";
import { type ClosedTab, wasClosedAsDuplicate } from "../../tabs/saved-tab";
import { shownAddress } from "@layby/shared";
import { RowList } from "../../ui/RowList";
import { TabRow } from "../../ui/TabRow";
import css from "./ClosedTabs.module.css";
import { whyClosed } from "./why";

function onceGone(element: Element, then: () => void) {
  if (!element.isConnected) return then();
  const watch = new MutationObserver(() => {
    if (element.isConnected) return;
    watch.disconnect();
    then();
  });
  watch.observe(element.ownerDocument.body, { childList: true, subtree: true });
}

export function ClosedTabs(props: {
  /** Newest first, and null while being read. */
  tabs: ClosedTab[] | null;
  onBack: () => void;
  onReopen: (key: string, title: string) => void;
  /** Resolves true once the row has been removed. */
  onRemove: (key: string, title: string) => Promise<boolean>;
  /** The last row has gone, so the focus needs somewhere else to be. */
  onEmptied: () => void;
  onClear: (count: number) => void;
}) {
  const { tabs } = props;
  const list = useRef<HTMLDivElement>(null);

  const crosses = () => [
    ...(list.current?.querySelectorAll<HTMLElement>("li > button:not([data-row])") ?? []),
  ];

  async function remove(tab: ClosedTab, title: string) {
    const at = tabs?.indexOf(tab) ?? -1;
    const pressed = crosses()[at];
    if (!(await props.onRemove(tab.key, title)) || !pressed) return;
    // The list is read again after the answer. Moving sooner can pick a row that's about to go.
    onceGone(pressed, () => {
      const left = crosses();
      const next = left[at] ?? left[at - 1];
      if (next) next.focus();
      else props.onEmptied();
    });
  }

  return (
    <>
      <div className={css.head}>
        <button
          type="button"
          className={css.back}
          aria-label="Back to tabs"
          title="Back to tabs"
          autoFocus
          onClick={props.onBack}
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <h2 className={css.heading}>Closed tabs</h2>
        {tabs !== null && tabs.length > 0 && (
          <button type="button" className={css.clear} onClick={() => props.onClear(tabs.length)}>
            Clear all
          </button>
        )}
      </div>
      {tabs?.length === 0 && <p className={css.none}>Tabs you or the timer close are kept here.</p>}
      {tabs !== null && tabs.length > 0 && (
        <div ref={list} className={css.scroll}>
          <RowList
            rows={tabs}
            keyOf={(tab) => tab.key}
            render={(tab) => {
              const title = tab.title || shownAddress(tab.url);
              return (
                <TabRow
                  icon={faviconUrl(tab.url)}
                  title={title}
                  titleText={title}
                  detail={whyClosed(tab.why)}
                  value={wasClosedAsDuplicate(tab.why) ? "Undo" : "Reopen"}
                  action
                  onOpen={() => props.onReopen(tab.key, title)}
                  onRemove={() => void remove(tab, title)}
                />
              );
            }}
          />
        </div>
      )}
    </>
  );
}
