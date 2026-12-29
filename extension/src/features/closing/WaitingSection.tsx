import { shownAddress } from "@layby/shared";
import { useEffect, useRef, useState } from "react";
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
  const section = useRef<HTMLElement>(null);
  if (tabs.length === 0) return null;

  async function answer(message: "close-waiting" | "keep-waiting", done: string) {
    const popup = section.current?.closest("[data-popup]");
    if (!(await run(() => ({ do: message }), done))) return;
    // The buttons go with the question, so the focus needs another place.
    const undo = popup?.querySelector<HTMLElement>('[role="status"] button');
    (undo ?? popup?.querySelector("input"))?.focus();
  }

  return (
    <section ref={section} aria-label="Ready to close">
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
        {hasAccess === false && (
          <Button
            wide
            onClick={() => {
              askPageAccess().catch((error: unknown) => {
                console.warn("Layby couldn't ask for website access.", error);
              });
            }}
          >
            Check for typed text
          </Button>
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
