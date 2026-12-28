import { faviconUrl } from "../../chrome/favicon";
import type { ClosedTab, OpenTab } from "../../tabs/saved-tab";
import { shownAddress } from "../../ui/address";
import { Marked } from "../../ui/Marked";
import { RowList } from "../../ui/RowList";
import { TabRow } from "../../ui/TabRow";
import { find, wordsIn } from "./search";

// Not Infinity, which can't be subtracted from itself when two windows have a tab in front.
const used = (tab: OpenTab) => (tab.active ? Number.MAX_SAFE_INTEGER : tab.lastUsed);

export function SearchResults(props: {
  query: string;
  open: OpenTab[];
  /** Newest first, and null while being read. */
  closed: ClosedTab[] | null;
  onOpen: (key: string) => void;
  /** Without it, a closed result can't be chosen. */
  onReopen?: (key: string, title: string) => void;
}) {
  const { onReopen } = props;
  const words = wordsIn(props.query);
  const found = [
    ...find(props.open, props.query).toSorted((a, b) => used(b) - used(a)),
    ...find(props.closed ?? [], props.query),
  ];
  if (found.length === 0) {
    return props.closed === null ? null : (
      <p role="status">
        Nothing matches “{props.query.trim()}”. Try a word from the title or the address.
      </p>
    );
  }
  return (
    <RowList
      rows={found}
      resetKey={props.query}
      // The two lists are read apart, so for a moment a tab can be in both.
      keyOf={(tab) => `${tab.state}:${tab.key}`}
      render={(tab) => {
        const address = shownAddress(tab.url);
        const title = tab.title || address;
        return (
          <TabRow
            icon={faviconUrl(tab.url)}
            title={<Marked text={title} words={words} />}
            titleText={title}
            detail={<Marked text={address} words={words} />}
            value={tab.state === "open" ? "Open" : "Closed"}
            onOpen={
              tab.state === "open"
                ? () => props.onOpen(tab.key)
                : onReopen && (() => onReopen(tab.key, title))
            }
          />
        );
      }}
    />
  );
}
