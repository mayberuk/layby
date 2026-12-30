import { shownAddress } from "@layby/shared";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { askPageAccess, hasPageAccess, onPageAccess } from "../../chrome/access";
import { faviconUrl } from "../../chrome/favicon";
import type { OpenTab } from "../../tabs/saved-tab";
import type { useAction } from "../../tabs/useAction";
import { Button } from "../../ui/Button";
import { RowList } from "../../ui/RowList";
import { TabRow } from "../../ui/TabRow";
import css from "./WaitingSection.module.css";

/** Null until Chrome has answered. */
function usePageAccess(): boolean | null {
  const [hasAccess, setHasAccess] = useState<boolean | null>(null);
  useEffect(() => {
    const look = () =>
      hasPageAccess().then(setHasAccess, (error: unknown) => {
        console.warn("Layby couldn't read its website access.", error);
      });
    void look();
    return onPageAccess(() => void look());
  }, []);
  return hasAccess;
}

export function WaitingSection(props: {
  tabs: OpenTab[];
  onOpen: (key: string) => void;
  run: ReturnType<typeof useAction>["run"];
}) {
  const { tabs, onOpen, run } = props;
  const hasAccess = usePageAccess();
  const [isExplaining, setExplaining] = useState(false);
  const [requestFailed, setRequestFailed] = useState(false);
  const section = useRef<HTMLElement>(null);
  const explanation = useRef<HTMLDivElement>(null);
  const explanationTitle = useId();
  const showExplanation = isExplaining && hasAccess === false && tabs.length > 0;

  useLayoutEffect(() => {
    if (showExplanation) explanation.current?.focus();
  }, [showExplanation]);

  if (tabs.length === 0) return null;
  const cantCheck = tabs.some((tab) => tab.waiting?.why === "unknown");

  function dismissExplanation() {
    setExplaining(false);
    section.current?.focus({ preventScroll: true });
  }

  function continueToChrome() {
    const request = askPageAccess();
    dismissExplanation();
    void request.catch((error: unknown) => {
      console.warn("Layby couldn't ask for website access.", error);
      setRequestFailed(true);
    });
  }

  async function answer(message: "close-waiting" | "keep-waiting", done: string) {
    const popup = section.current?.closest("[data-popup]");
    if (!(await run(() => ({ do: message }), done))) return;
    // The buttons go with the question, so the focus needs another place.
    const undo = popup?.querySelector<HTMLElement>('[role="status"] button');
    (undo ?? popup?.querySelector("input"))?.focus();
  }

  return (
    <section ref={section} aria-label="Ready to close" tabIndex={-1}>
      <h2>
        Ready to close <span className={css.count}>{tabs.length}</span>
      </h2>
      <div className={css.answers}>
        <div className={css.both}>
          <Button
            onClick={() =>
              void answer("close-waiting", tabs.length === 1 ? "Tab closed." : "Tabs closed.")
            }
          >
            Close all
          </Button>
          <Button onClick={() => void answer("keep-waiting", "")}>Keep all</Button>
        </div>
        <p className={css.warning}>Closing loses typed text</p>
        {cantCheck && hasAccess !== null && (
          <p className={css.warning}>
            {hasAccess
              ? "Can’t check: Layby couldn’t look into the page"
              : "Can’t check without website access, so nothing here closes by itself"}
          </p>
        )}
        {showExplanation ? (
          <div
            ref={explanation}
            className={css.explanation}
            role="group"
            aria-labelledby={explanationTitle}
            tabIndex={-1}
          >
            <p id={explanationTitle}>
              Chrome will ask to “Read and change all your data on all websites”
            </p>
            <p>It’s optional. Layby looks for typed text, then closes the tabs that have none.</p>
            <div className={css.both}>
              <Button main onClick={continueToChrome}>
                Continue
              </Button>
              <Button onClick={dismissExplanation}>Cancel</Button>
            </div>
          </div>
        ) : (
          hasAccess === false && (
            <>
              {requestFailed && (
                <p className={css.warning} role="alert">
                  Couldn’t ask Chrome
                </p>
              )}
              <Button
                wide
                onClick={() => {
                  setRequestFailed(false);
                  setExplaining(true);
                }}
              >
                Check for typed text
              </Button>
            </>
          )
        )}
      </div>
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
              value={tab.waiting?.why === "text" ? "Typed text" : "Can’t check"}
              onOpen={() => onOpen(tab.key)}
            />
          );
        }}
      />
    </section>
  );
}
