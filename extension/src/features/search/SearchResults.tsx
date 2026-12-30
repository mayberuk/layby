import { shownAddress } from "@layby/shared";
import { faviconUrl } from "../../chrome/favicon";
import type { ClosedTab, OpenTab, SnoozedTab } from "../../tabs/saved-tab";
import { Marked } from "../../ui/Marked";
import { RowList } from "../../ui/RowList";
import { TabRow } from "../../ui/TabRow";
import { byLastUsed, find, wordsIn } from "./search";
import type { Elsewhere } from "./useElsewhere";

type FoundTab = {
  state: "elsewhere";
  profile: string;
  name: string;
  tab: number;
  title: string;
  url: string;
};

function state(tab: OpenTab | ClosedTab | SnoozedTab): string {
  if (tab.state === "snoozed") return "Snoozed";
  if (tab.state === "closed") return "Closed";
  return tab.dormant ? "Dormant" : "Open";
}

export function SearchResults(props: {
  query: string;
  open: OpenTab[];
  /** Soonest first. */
  snoozed?: SnoozedTab[];
  /** Newest first, and null while being read. */
  closed: ClosedTab[] | null;
  onOpen: (key: string) => void;
  /** Opens a snoozed tab now. */
  onWake?: (key: string, title: string) => void;
  /** Without it, a closed result can't be chosen. */
  onReopen?: (key: string, title: string) => void;
  /** What other profiles have open. */
  elsewhere?: Elsewhere;
  /** Brings a tab in another profile forward. */
  onShow?: (profile: string, tab: number) => void;
}) {
  const { onReopen, onShow, onWake, elsewhere } = props;
  const words = wordsIn(props.query);
  const found = [
    ...find(props.open, props.query).toSorted(byLastUsed),
    ...(elsewhere?.found ?? []).flatMap(({ id, name, tabs }) =>
      tabs.map((tab): FoundTab => ({ ...tab, state: "elsewhere", profile: id, name })),
    ),
    ...find(props.snoozed ?? [], props.query),
    ...find(props.closed ?? [], props.query),
  ];
  if (found.length === 0) {
    return props.closed === null || elsewhere?.isAnswered === false ? null : (
      <p role="status">
        Nothing matches “{props.query.trim()}”. Try a word from the title or the address.
      </p>
    );
  }
  return (
    <RowList
      rows={found}
      resetKey={props.query}
      // The lists are read apart, so for a moment a tab can be in two.
      keyOf={(tab) =>
        `${tab.state}:${tab.state === "elsewhere" ? `${tab.profile}:${tab.tab}` : tab.key}`
      }
      render={(tab) => {
        const address = shownAddress(tab.url);
        const title = tab.title || address;
        return (
          <TabRow
            icon={faviconUrl(tab.url)}
            title={<Marked text={title} words={words} />}
            titleText={title}
            detail={<Marked text={address} words={words} />}
            value={tab.state === "elsewhere" ? `Open in ${tab.name}` : state(tab)}
            onOpen={
              tab.state === "elsewhere"
                ? onShow && (() => onShow(tab.profile, tab.tab))
                : tab.state === "open"
                  ? () => props.onOpen(tab.key)
                  : tab.state === "snoozed"
                    ? onWake && (() => onWake(tab.key, title))
                    : onReopen && (() => onReopen(tab.key, title))
            }
          />
        );
      }}
    />
  );
}
