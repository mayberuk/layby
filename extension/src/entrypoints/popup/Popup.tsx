import { ChevronRight, Search } from "lucide-react";
import { type KeyboardEvent, useRef, useState } from "react";
import { currentWindowId } from "../../chrome/tabs";
import { ClosedTabs } from "../../features/closed-tabs/ClosedTabs";
import { CurrentTab } from "../../features/open-tabs/CurrentTab";
import { OpenTabs } from "../../features/open-tabs/OpenTabs";
import { SearchResults } from "../../features/search/SearchResults";
import { useAction } from "../../tabs/useAction";
import { useClosedTabs, useTabs } from "../../tabs/useTabs";
import { moveFocus } from "../../ui/arrow-keys";
import { Button } from "../../ui/Button";
import { Message } from "../../ui/Message";
import css from "./Popup.module.css";

const SEARCH = "Find any tab, open or closed";

export function Popup() {
  const view = useTabs();
  const [query, setQuery] = useState("");
  const isSearching = query.trim() !== "";
  const [isListShown, setListShown] = useState(false);
  const closed = useClosedTabs(isSearching || isListShown);
  const { shown, run, hide } = useAction();
  const popup = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);

  const goTo = (key: string) => void run(() => ({ do: "go", key }), "");
  const focusUndo = () =>
    popup.current?.querySelector<HTMLElement>('[role="status"] button')?.focus();

  function showTabs() {
    setQuery("");
    setListShown(false);
    hide();
    search.current?.focus();
  }

  async function reopen(key: string, title: string) {
    const isOpen = await run(
      async () => ({ do: "reopen", key, windowId: await currentWindowId() }),
      `${title} is open again.`,
    );
    if (!isOpen) return;
    // Not showTabs, which would hide the message.
    setQuery("");
    setListShown(false);
    search.current?.focus();
  }

  async function clear(count: number) {
    const done = `${count} closed ${count === 1 ? "tab" : "tabs"} cleared.`;
    if (await run(() => ({ do: "clear" }), done)) focusUndo();
  }

  function undo(id: string) {
    search.current?.focus();
    void run(() => ({ do: "undo", id }), "");
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.nativeEvent.isComposing) return;
    const target = event.target as HTMLElement;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      moveFocus(target, event.key === "ArrowDown" ? 1 : -1);
      if (document.activeElement !== target) event.preventDefault();
    } else if (event.key === "Enter" && target === search.current && isSearching) {
      const first = event.currentTarget.querySelector<HTMLElement>("[data-row]");
      if (!first) return;
      event.preventDefault();
      first.click();
    } else if (event.key === "Escape" && (query !== "" || isListShown)) {
      // Left alone, Escape closes the popup.
      event.preventDefault();
      showTabs();
    }
  }

  const current =
    view.status === "ready" ? view.open.find((tab) => tab.tabId === view.currentTabId) : undefined;
  const others = view.status === "ready" ? view.open.filter((tab) => tab !== current) : [];

  return (
    <div ref={popup} className={css.popup} data-popup onKeyDown={onKeyDown}>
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
            hide();
            setListShown(false);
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
            <SearchResults
              query={query}
              open={view.open}
              closed={closed}
              onOpen={goTo}
              onReopen={(key, title) => void reopen(key, title)}
            />
          </div>
        ) : isListShown ? (
          <ClosedTabs
            tabs={closed}
            onBack={showTabs}
            onReopen={(key, title) => void reopen(key, title)}
            onRemove={(key, title) => run(() => ({ do: "remove", key }), `${title} removed.`)}
            onEmptied={focusUndo}
            onClear={(count) => void clear(count)}
          />
        ) : (
          <>
            {current && (
              <CurrentTab
                tab={current}
                onPin={() =>
                  void run(
                    () => ({ do: "pin", key: current.key, pinned: !current.pinned }),
                    current.pinned ? "Unpinned." : "Pinned.",
                  )
                }
              />
            )}
            {others.length > 0 && (
              <div className={css.scroll}>
                <OpenTabs tabs={others} onOpen={goTo} />
              </div>
            )}
            <button
              type="button"
              className={css.foot}
              onClick={() => {
                hide();
                setListShown(true);
              }}
            >
              <span>Closed tabs</span>
              <span className={css.count}>{view.closedCount}</span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </>
        ))}
      {shown && (
        <Message
          text={shown.text}
          onUndo={shown.undo === null ? undefined : () => undo(shown.undo!)}
        />
      )}
    </div>
  );
}
