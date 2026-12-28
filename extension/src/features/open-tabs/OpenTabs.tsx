import { now } from "../../chrome/clock";
import { faviconUrl } from "../../chrome/favicon";
import type { OpenTab } from "../../tabs/saved-tab";
import { shownAddress } from "../../ui/address";
import { RowList } from "../../ui/RowList";
import { TabRow } from "../../ui/TabRow";
import { ago } from "./ago";

export function OpenTabs(props: { tabs: OpenTab[]; onOpen: (key: string) => void }) {
  if (props.tabs.length === 0) return null;
  const time = now();
  // The current tab isn't in this list, so an active one is in front in another window.
  const used = (tab: OpenTab) => (tab.active ? time : tab.lastUsed);
  return (
    <section>
      <h2>Recently used</h2>
      <RowList
        rows={props.tabs.toSorted((a, b) => used(b) - used(a))}
        keyOf={(tab) => tab.key}
        render={(tab) => {
          const title = tab.title || shownAddress(tab.url);
          return (
            <TabRow
              icon={faviconUrl(tab.url)}
              title={title}
              titleText={title}
              value={tab.pinned ? "Pinned" : ago(used(tab), time)}
              onOpen={() => props.onOpen(tab.key)}
            />
          );
        }}
      />
    </section>
  );
}
