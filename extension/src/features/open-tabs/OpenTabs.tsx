import { shownAddress } from "@layby/shared";
import { faviconUrl } from "../../chrome/favicon";
import { RowList } from "../../ui/RowList";
import { TabRow } from "../../ui/TabRow";
import css from "./OpenTabs.module.css";
import type { Section } from "./sections";

export function OpenTabs(props: {
  sections: Section[];
  onOpen: (key: string) => void;
  /** Opens a snoozed tab now. */
  onWake: (key: string, title: string) => void;
}) {
  return props.sections.map(({ title: heading, rows }) => (
    <section key={heading}>
      <h2>{heading}</h2>
      <RowList
        rows={rows}
        keyOf={({ tab }) => `${tab.state}:${tab.key}`}
        render={({ tab, value, soon, dormant }) => {
          const title = tab.title || shownAddress(tab.url);
          return (
            <TabRow
              icon={faviconUrl(tab.url)}
              title={title}
              titleText={title}
              detail={dormant ? "Dormant" : undefined}
              value={soon ? <span className={css.soon}>{value}</span> : value}
              onOpen={() =>
                tab.state === "open" ? props.onOpen(tab.key) : props.onWake(tab.key, title)
              }
            />
          );
        }}
      />
    </section>
  ));
}
