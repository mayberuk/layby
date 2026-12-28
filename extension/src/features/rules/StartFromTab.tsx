import { readRules, shownAddress, type Shared } from "@layby/shared";
import { useEffect, useRef } from "react";
import { faviconUrl } from "../../chrome/favicon";
import type { OpenTab } from "../../tabs/saved-tab";
import { Button } from "../../ui/Button";
import { TabRow } from "../../ui/TabRow";
import css from "./RuleEditor.module.css";

export function StartFromTab(props: {
  shared: Shared;
  tabs: OpenTab[];
  onPick: (key: string) => void;
  onBlank: () => void;
  onCancel: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!root.current?.contains(document.activeElement)) {
      opener.current = document.activeElement as HTMLElement | null;
    }
    root.current?.querySelector("button")?.focus();
  }, []);

  function cancel() {
    props.onCancel();
    opener.current?.focus();
  }

  const rules = readRules(props.shared);
  // Tabs that no rule speaks for come first.
  const tabs = props.tabs
    .map((tab) => ({ tab, covered: rules.settle(tab).matched.length > 0 }))
    .sort((a, b) => Number(a.covered) - Number(b.covered));

  return (
    <div
      ref={root}
      className={`${css.card} ${css.starter}`}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        cancel();
      }}
    >
      <h3 className={css.startTitle}>Start from a tab</h3>
      {tabs.length === 0 && <p className={css.none}>No open tabs to start from.</p>}
      <ul className={css.pick}>
        {tabs.map(({ tab, covered }) => {
          const address = shownAddress(tab.url);
          return (
            <TabRow
              key={tab.key}
              icon={faviconUrl(tab.url)}
              title={tab.title || address}
              titleText={tab.title || address}
              detail={address}
              value={covered ? "Has a rule" : ""}
              onOpen={() => props.onPick(tab.key)}
            />
          );
        })}
      </ul>
      <div className={css.foot}>
        <Button onClick={props.onBlank}>Start blank</Button>
        <Button onClick={cancel}>Cancel</Button>
      </div>
    </div>
  );
}
