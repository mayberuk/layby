import { sayTime, shownAddress } from "@layby/shared";
import { faviconUrl } from "../../chrome/favicon";
import type { OpenTab } from "../../tabs/saved-tab";
import { RowList } from "../../ui/RowList";
import { TabRow } from "../../ui/TabRow";

export function WouldHaveClosed(props: {
  tabs: { tab: OpenTab; why: string }[];
  starts: number;
  now: number;
  onOpen: (key: string) => void;
}) {
  // A week from now is the same weekday, which needs no "next" here.
  const starts = sayTime(new Date(props.starts), new Date(props.now)).replace(/^next /, "");
  const on = /^(today|tomorrow)/.test(starts) ? "" : "on ";
  return (
    <>
      <p>
        Closing starts {on}
        {starts}.
      </p>
      <RowList
        rows={props.tabs}
        keyOf={({ tab }) => tab.key}
        render={({ tab, why }) => {
          const title = tab.title || shownAddress(tab.url);
          return (
            <TabRow
              icon={faviconUrl(tab.url)}
              title={title}
              titleText={title}
              detail={why}
              value={null}
              onOpen={() => props.onOpen(tab.key)}
            />
          );
        }}
      />
    </>
  );
}
