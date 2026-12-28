import { Search } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import { ask } from "../../chrome/messages";
import { CurrentTab } from "../../features/open-tabs/CurrentTab";
import { OpenTabs } from "../../features/open-tabs/OpenTabs";
import { SearchResults } from "../../features/search/SearchResults";
import { useClosedTabs, useTabs } from "../../tabs/useTabs";
import { moveFocus } from "../../ui/arrow-keys";
import { Button } from "../../ui/Button";
import css from "./Popup.module.css";

const SEARCH = "Find any tab, open or closed";

export function Popup() {
  const view = useTabs();
  const [query, setQuery] = useState("");
  const isSearching = query.trim() !== "";
  const closed = useClosedTabs(isSearching);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);

  const goTo = (key: string) => void ask({ do: "go", key });

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;
    const target = event.target as HTMLElement;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      moveFocus(target, event.key === "ArrowDown" ? 1 : -1);
      if (document.activeElement !== target) event.preventDefault();
    } else if (event.key === "Enter" && target === search.current && isSearching) {
      // Open results come first, and only they can be chosen.
      const first = event.currentTarget.querySelector<HTMLElement>("[data-row]");
      if (!first) return;
      event.preventDefault();
      first.click();
    } else if (event.key === "Escape" && query !== "") {
      // Left alone, Escape closes the popup.
      event.preventDefault();
      setQuery("");
      search.current?.focus();
    }
  }

  const current =
    view.status === "ready" ? view.open.find((tab) => tab.tabId === view.currentTabId) : undefined;
  const others = view.status === "ready" ? view.open.filter((tab) => tab !== current) : [];

  return (
    <div className={css.popup} data-popup onKeyDown={onKeyDown}>
      <div className={css.find}>
        <Search size={16} aria-hidden="true" />
        <input
          ref={search}
          autoFocus
          type="text"
          value={query}
          placeholder={SEARCH}
          aria-label={SEARCH}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => {
            // Left near the end, a shortened list would load its next rows at once.
            results.current?.scrollTo(0, 0);
            setQuery(event.target.value);
          }}
        />
      </div>
      {view.status === "failed" && (
        <div className={css.failed}>
          <p role="alert">Layby couldn’t read your tabs.</p>
          <Button
            onClick={() => {
              view.retry();
              search.current?.focus();
            }}
          >
            Try again
          </Button>
        </div>
      )}
      {view.status === "ready" &&
        (isSearching ? (
          <div ref={results} className={css.scroll}>
            <SearchResults query={query} open={view.open} closed={closed} onOpen={goTo} />
          </div>
        ) : (
          <>
            {current && <CurrentTab tab={current} />}
            {others.length > 0 && (
              <div className={css.scroll}>
                <OpenTabs tabs={others} onOpen={goTo} />
              </div>
            )}
          </>
        ))}
    </div>
  );
}
