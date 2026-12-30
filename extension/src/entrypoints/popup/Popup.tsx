import { readRules, sayTime, shownAddress } from "@layby/shared";
import { ArrowLeft, ChevronRight, Search, Settings } from "lucide-react";
import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { now } from "../../chrome/clock";
import { faviconUrl } from "../../chrome/favicon";
import { ask } from "../../chrome/messages";
import { openRules } from "../../chrome/pages";
import { currentWindowId } from "../../chrome/tabs";
import { popupView } from "../../chrome/toolbar";
import { ClosedTabs } from "../../features/closed-tabs/ClosedTabs";
import { waitingReason } from "../../features/closing/may-close";
import { WaitingSection } from "../../features/closing/WaitingSection";
import { WouldHaveClosed } from "../../features/first-week/WouldHaveClosed";
import { MoveView } from "../../features/move/MoveView";
import { CurrentTab } from "../../features/open-tabs/CurrentTab";
import { OpenTabs } from "../../features/open-tabs/OpenTabs";
import {
  describeCurrent,
  sections,
  type SectionsInput,
  wouldHaveClosed,
} from "../../features/open-tabs/sections";
import { questionCard } from "../../features/questions/card-state";
import { QuestionPanel } from "../../features/questions/QuestionPanel";
import { SearchResults } from "../../features/search/SearchResults";
import { useElsewhere } from "../../features/search/useElsewhere";
import { SnoozeView } from "../../features/snooze/SnoozeView";
import type { Ask } from "../../tabs/messages";
import { useProfiles } from "../../profiles/useProfiles";
import type { OpenTab } from "../../tabs/saved-tab";
import { useAction } from "../../tabs/useAction";
import { useSettings } from "../../tabs/useSettings";
import { useClosedTabs, useTabs } from "../../tabs/useTabs";
import { moveFocus } from "../../ui/arrow-keys";
import { Button } from "../../ui/Button";
import { Message } from "../../ui/Message";
import css from "./Popup.module.css";

const SEARCH = "Find any tab, open or closed";
/** How often the times on screen are worked out again while nothing changes. */
const TICK = 30_000;

export function Popup() {
  const view = useTabs();
  const settings = useSettings();
  const [query, setQuery] = useState("");
  const isSearching = query.trim() !== "";
  const [list, setList] = useState<"closed" | "first-week" | "move" | null>(null);
  const closed = useClosedTabs(isSearching || list === "closed");
  const elsewhere = useElsewhere(query);
  const { others } = useProfiles();
  const { shown, run, edit, say, hide } = useAction();
  /** The key of the tab the snooze view is for. */
  const [snoozing, setSnoozing] = useState<string | null>(null);
  const [isSnoozeWanted, setSnoozeWanted] = useState(false);
  const [clock, setClock] = useState(() => ({ view, settings, time: now() }));
  if (clock.view !== view || clock.settings !== settings) {
    setClock({ view, settings, time: now() });
  }
  const popup = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timer = setInterval(() => setClock((last) => ({ ...last, time: now() })), TICK);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    popupView()
      .then((wanted) => wanted === "snooze" && setSnoozeWanted(true))
      .catch((error: unknown) => console.warn("Layby couldn't read what to show.", error));
    // Only takes the mark off the icon, so there's nothing to say if it fails.
    void ask({ do: "seen" }).catch(() => {});
  }, []);

  const input: SectionsInput | null =
    view.status === "ready" && settings.status === "ready"
      ? {
          open: view.open,
          snoozed: view.snoozed,
          duplicates: view.duplicates,
          shared: settings.settings.shared,
          linksOn: settings.settings.linksOn,
          watch: settings.watch,
          installedAt: settings.settings.installedAt,
          currentTabId: view.currentTabId,
          now: clock.time,
        }
      : null;
  const current = input?.open.find((tab) => tab.tabId === input.currentTabId);
  const described =
    input && current
      ? describeCurrent(current, input.shared, input.linksOn, input.duplicates.has(current.key))
      : null;
  const waiting: OpenTab[] = [];
  if (input && settings.status === "ready") {
    const given = { settings: settings.settings, rules: readRules(input.shared, input.linksOn) };
    for (const tab of input.open) {
      if (
        tab.tabId !== input.currentTabId &&
        waitingReason(tab, given, input.now, input.duplicates)
      ) {
        waiting.push(tab);
      }
    }
  }
  const waitingKeys = new Set(waiting.map(({ key }) => key));
  const headings = input
    ? sections({ ...input, open: input.open.filter((tab) => !waitingKeys.has(tab.key)) })
    : [];
  const week = input ? wouldHaveClosed(input) : null;
  const overdue = week?.tabs.length ?? 0;
  const away = input?.open.find((tab) => tab.key === snoozing);
  if (isSnoozeWanted && current) {
    setSnoozeWanted(false);
    setSnoozing(current.key);
  }

  const goTo = (key: string) => void run(() => ({ do: "go", key }), "");
  const showElsewhere = (to: string, tab: number) => void run(() => ({ do: "show", to, tab }), "");
  // Undo is the last button of a message.
  const focusUndo = () =>
    [...(popup.current?.querySelectorAll<HTMLElement>('[role="status"] button') ?? [])]
      .at(-1)
      ?.focus();

  function showTabs() {
    setQuery("");
    setList(null);
    hide();
    search.current?.focus();
  }

  function show(wanted: "closed" | "first-week" | "move") {
    hide();
    setList(wanted);
    if (wanted === "move") search.current?.focus();
  }

  async function openAgain(message: () => Ask | Promise<Ask>, title: string) {
    if (!(await run(message, `${title} is open again.`))) return;
    // Not showTabs, which would hide the message.
    setQuery("");
    setList(null);
    search.current?.focus();
  }

  const reopen = (key: string, title: string) =>
    void openAgain(async () => ({ do: "reopen", key, windowId: await currentWindowId() }), title);

  const wake = (key: string, title: string) => void openAgain(() => ({ do: "back", key }), title);

  async function clear(count: number) {
    const done = `${count} closed ${count === 1 ? "tab" : "tabs"} cleared.`;
    if (await run(() => ({ do: "clear" }), done)) focusUndo();
  }

  function undo(id: string) {
    search.current?.focus();
    void run(() => ({ do: "undo", id }), "");
  }

  async function alwaysPin(site: string) {
    if (await edit({ type: "pin-site", id: crypto.randomUUID(), site })) focusUndo();
  }

  function pin(tab: OpenTab, site: string | null) {
    const pinned = !tab.pinned;
    void run(
      () => ({ do: "pin", key: tab.key, pinned }),
      pinned ? "Pinned." : "Unpinned.",
      pinned && site !== null
        ? { label: "Always pin this site", onPress: () => void alwaysPin(site) }
        : undefined,
    );
  }

  function snooze(tab: OpenTab, until: number) {
    setSnoozing(null);
    if (view.status === "ready" && view.open.length === 1) {
      say("That’s your last open tab, so it stays.");
      return;
    }
    const said = sayTime(new Date(until), new Date(now()));
    void run(() => ({ do: "snooze", key: tab.key, until }), `Snoozed until ${said}.`);
  }

  function toRules(rule: string | null, key: string) {
    const at = new URLSearchParams(rule === null ? { tab: key } : { rule });
    openRules(at.toString()).catch(() => say("That didn’t work. Try again."));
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
    } else if (event.key === "Escape" && (query !== "" || list !== null)) {
      // Left alone, Escape closes the popup.
      event.preventDefault();
      showTabs();
    }
  }

  const failed = [view, settings].flatMap((each) => (each.status === "failed" ? [each] : []));

  return (
    <div ref={popup} className={css.popup} data-popup onKeyDown={onKeyDown}>
      {away && input ? (
        <SnoozeView
          title={away.title || shownAddress(away.url)}
          icon={faviconUrl(away.url)}
          now={new Date(input.now)}
          onBack={() => setSnoozing(null)}
          onSnooze={(until) => snooze(away, until)}
        />
      ) : (
        <>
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
                setList(null);
                setQuery(event.target.value);
              }}
            />
            <button
              type="button"
              className={css.gear}
              aria-label="Settings"
              title="Settings"
              onClick={() =>
                void openRules("pane=closing").catch(() => say("That didn’t work. Try again."))
              }
            >
              <Settings size={16} aria-hidden="true" />
            </button>
          </div>
          {failed.length > 0 && (
            <div className={css.failed}>
              <p role="alert">Layby couldn’t read your tabs.</p>
              <Button
                onClick={() => {
                  for (const each of failed) each.retry();
                  search.current?.focus();
                }}
              >
                Try again
              </Button>
            </div>
          )}
          {input &&
            (isSearching ? (
              <div ref={results} className={css.scroll}>
                <SearchResults
                  query={query}
                  open={input.open}
                  snoozed={input.snoozed}
                  closed={closed}
                  onOpen={goTo}
                  onWake={wake}
                  onReopen={reopen}
                  elsewhere={elsewhere}
                  onShow={showElsewhere}
                />
              </div>
            ) : list === "move" && current ? (
              <MoveView tab={current} run={run} onBack={() => setList(null)} />
            ) : list === "closed" ? (
              <ClosedTabs
                tabs={closed}
                onBack={showTabs}
                onReopen={reopen}
                onRemove={(key, title) => run(() => ({ do: "remove", key }), `${title} removed.`)}
                onEmptied={focusUndo}
                onClear={(count) => void clear(count)}
              />
            ) : list === "first-week" && week ? (
              <>
                <div className={css.head}>
                  <button
                    type="button"
                    className={css.back}
                    aria-label="Back to tabs"
                    title="Back to tabs"
                    autoFocus
                    onClick={showTabs}
                  >
                    <ArrowLeft size={16} aria-hidden="true" />
                  </button>
                  <h2 className={css.heading}>Would have closed</h2>
                </div>
                <div className={css.scroll}>
                  <WouldHaveClosed
                    tabs={week.tabs}
                    starts={week.starts}
                    now={input.now}
                    onOpen={goTo}
                  />
                </div>
              </>
            ) : (
              <>
                {current && <QuestionPanel tab={current} run={run} />}
                {current && described && (
                  <CurrentTab
                    tab={current}
                    line={described.line}
                    hasRule={described.rule !== null}
                    asked={questionCard(current, others)?.kind}
                    onRule={() => toRules(described.rule, current.key)}
                    onSnooze={() => {
                      hide();
                      setSnoozing(current.key);
                    }}
                    onKeep={() =>
                      void run(() => ({ do: "keep", key: current.key, kept: !current.kept }), "")
                    }
                    onPin={() => pin(current, described.site)}
                    onMove={() => show("move")}
                  />
                )}
                {(waiting.length > 0 || headings.length > 0) && (
                  <div className={css.scroll}>
                    <WaitingSection tabs={waiting} onOpen={goTo} run={run} />
                    <OpenTabs sections={headings} onOpen={goTo} onWake={wake} />
                  </div>
                )}
                {overdue > 0 && (
                  <button type="button" className={css.foot} onClick={() => show("first-week")}>
                    <span>Would have closed</span>
                    <span className={css.count}>{overdue}</span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </button>
                )}
                <button type="button" className={css.foot} onClick={() => show("closed")}>
                  <span>Closed tabs</span>
                  <span className={css.count}>{view.status === "ready" && view.closedCount}</span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </>
            ))}
        </>
      )}
      {shown && (
        <Message
          text={shown.text}
          extra={shown.extra}
          onUndo={shown.undo === null ? undefined : () => undo(shown.undo!)}
        />
      )}
    </div>
  );
}
