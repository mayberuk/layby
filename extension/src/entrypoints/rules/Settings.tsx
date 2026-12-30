import {
  applyEdit,
  type Edit,
  FIRST_WEEK,
  type Rule,
  type Settings as Stored,
  type Shared,
} from "@layby/shared";
import {
  AlarmClock,
  ArrowRight,
  CircleUserRound,
  Keyboard,
  Link2,
  ListTree,
  Plus,
  TimerOff,
} from "lucide-react";
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { laybyVersion } from "../../chrome/about";
import { now } from "../../chrome/clock";
import { ask } from "../../chrome/messages";
import { openWelcome } from "../../chrome/pages";
import { LinksSection } from "../../features/links/LinksSection";
import { type LinksSetup, linksSetupFrom, saveQueue } from "../../features/links/links-step";
import { wouldHaveClosed } from "../../features/open-tabs/sections";
import { OrderChips } from "../../features/order/OrderChips";
import { AnyOtherTab } from "../../features/rules/AnyOtherTab";
import { ClosingPane } from "../../features/rules/ClosingPane";
import { type Editing, RuleList } from "../../features/rules/RuleList";
import { healthOf, profilesAlike } from "../../features/settings/helper-health";
import { MorePane } from "../../features/settings/MorePane";
import { type Pane, paneFor } from "../../features/settings/panes";
import { INSTALL } from "../../features/settings/HelperSection";
import { ProfilesPane } from "../../features/settings/ProfilesPane";
import { FILE_NAME, readFile, writeFile } from "../../features/settings/settings-file";
import { SnoozePane } from "../../features/settings/SnoozePane";
import { useProfiles } from "../../profiles/useProfiles";
import type { Ask } from "../../tabs/messages";
import { useAction } from "../../tabs/useAction";
import { type SettingsView, useSettings } from "../../tabs/useSettings";
import { useClosedTabs, useTabs } from "../../tabs/useTabs";
import { Brand } from "../../ui/Brand";
import { Button } from "../../ui/Button";
import { Message } from "../../ui/Message";
import { Lead, PaneHead } from "../../ui/Pane";
import { EVERY_PROFILE, LinkButton, Row, Rows, Scope } from "../../ui/Rows";
import { Section } from "../../ui/Section";
import { Select } from "../../ui/Select";
import { Switch } from "../../ui/Switch";
import { usePageAccess } from "../../ui/usePageAccess";
import css from "./Settings.module.css";

function onHashChange(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

const isEditor = (editing: Editing) => editing !== null && editing !== "start";

/** Which rule list has something open, so that only that one shows it. */
type Open = { kind: Rule["when"]; at: Editing };

const CLOSED: Open = { kind: "tab", at: null };

type Prefs = Extract<Ask, { do: "prefer" }>["prefs"];

/** What the page itself has to say, and how to take it back. */
type Note = { text: string; undo?: () => void };

const NAMES: Record<Pane, string> = {
  closing: "Closing",
  rules: "Rules",
  links: "Links",
  snooze: "Snooze",
  profiles: "Profiles",
  more: "Shortcuts and data",
};

const NEW_RULE = "[data-new] button";
const NEW_LINK_RULE = "[data-new-link] button";
const newRuleOf = (kind: Rule["when"]) => (kind === "link" ? NEW_LINK_RULE : NEW_RULE);
const labelled = (label: string) => `[aria-label="${label}"]`;
const TIME_LABELS = {
  morning: "Morning",
  afternoon: "Afternoon",
  evening: "Evening",
  tonight: "“Tonight” means",
} as const;

/** Where the focus goes once an edit is undone. */
function placeOf(edit: Edit, shared: Shared): string {
  const row = (id: string) => `[data-rule="${CSS.escape(id)}"]`;
  switch (edit.type) {
    case "save-rule":
      // Undoing a new rule takes its row away.
      return shared.rules.some(({ id }) => id === edit.rule.id)
        ? row(edit.rule.id)
        : newRuleOf(edit.rule.when);
    case "delete-rule":
    case "move-rule":
    case "rename-group":
      return row(edit.id);
    case "order":
    case "move-chip":
      return "[data-order] button";
    case "limits":
      return labelled(edit.dormantAfter !== undefined ? "Go dormant after" : "Close after");
    case "links-join":
      return "[data-links-join] [role=switch]";
    case "switches":
      // Close duplicates is the last row of its list.
      return edit.closesUnused !== undefined
        ? "[data-closing] [role=switch]"
        : "[data-closing] li:last-child [role=switch]";
    case "other-link":
      return labelled("Any other link opens in");
    case "snooze-times":
      return labelled(TIME_LABELS[Object.keys(edit.times)[0] as keyof typeof TIME_LABELS]);
    case "restore":
      return "[data-restore] button";
    case "pin-site":
      return NEW_RULE;
    case "batch": {
      const main = edit.edits.find(({ type }) => type === "save-rule" || type === "delete-rule");
      return main ? placeOf(main, shared) : NEW_RULE;
    }
  }
}

export function Settings() {
  const settings = useSettings();
  const view = useTabs();
  const profiles = useProfiles();
  // While the helper is being tried it has no answer, so the last one stays up.
  const [settled, setSettled] = useState(profiles);
  if (profiles.helper !== "connecting" && profiles !== settled) setSettled(profiles);
  const known = profiles.helper === "connecting" ? settled : profiles;
  const [pane, setPane] = useState<Pane>("rules");
  const [open, setOpen] = useState<Open>(CLOSED);
  const editing = open.at;
  const editingIn = (kind: Rule["when"]) => (open.kind === kind ? open.at : null);
  const closed = useClosedTabs(isEditor(editing), { optional: true });
  const { shown, run, edit, say, hide } = useAction();
  const [note, setNote] = useState<Note | null>(null);
  const [isExplaining, setExplaining] = useState(false);
  const access = usePageAccess();
  const [saves] = useState(saveQueue);
  const address = useSyncExternalStore(
    onHashChange,
    () => location.hash,
    () => location.hash,
  );
  const page = useRef<HTMLElement>(null);
  /** The edit the rule list has just handed over, until it says whether to close. */
  const handed = useRef<Promise<boolean> | null>(null);
  /** What to open once the open editor has saved. */
  const wanted = useRef<Open | null>(null);
  /** The pane to show once the open editor has saved. */
  const leaving = useRef<(() => void) | null>(null);
  const undoPlace = useRef("");
  /** The settings of this profile that a restore changed, which its Undo puts back too. */
  const restored = useRef<Prefs | null>(null);
  const returnTo = useRef<string | null>(null);
  const wasEditing = useRef(false);
  const isRetrying = useRef(false);
  /** A link inside a pane goes away with it, which would leave the focus on the page. */
  const isFollowing = useRef(false);

  const stored = settings.status === "ready" ? settings.settings : null;
  const shared = stored?.shared ?? null;

  const [seenAddress, setSeenAddress] = useState("");
  const [linksSetup, setLinksSetup] = useState<LinksSetup>(null);
  // Waits for the rules, because a rule the address names says which pane holds it.
  if (address !== seenAddress && shared) {
    setSeenAddress(address);
    const asked = new URLSearchParams(address.slice(1));
    const rule = shared.rules.find(({ id }) => id === asked.get("rule"));
    const next = rule?.when === "link" ? "links" : paneFor(asked);
    if (next && next !== pane) {
      setPane(next);
      setOpen(CLOSED);
      setExplaining(false);
    }
    if (address) setNote(null);
    const setup = linksSetupFrom(asked);
    if (setup && next === "links") setLinksSetup(setup);
  }
  const isReady = shared !== null && view.status === "ready";
  const isFailed = settings.status === "failed" || view.status === "failed";

  const profileId = stored?.profileId;
  const linksOn = stored?.linksOn === true;
  const named =
    profileId === undefined
      ? undefined
      : [{ id: profileId, name: "This profile" }, ...known.others];
  // Only a connected helper lists the other profiles, so without it a missing one isn't gone.
  if (named && known.helper !== "here") {
    for (const { then } of shared?.rules ?? []) {
      const id = then.profile;
      if (id !== undefined && !named.some((one) => one.id === id))
        named.push({ id, name: "another profile" });
    }
  }

  const find = (selector: string) => page.current?.querySelector<HTMLElement>(selector);
  // By its place, the first button under the editor, because a group or address part can be
  // called "Done" too.
  const doneButton = () =>
    find(":is([data-tabs], [data-link-rules]) li > div:has([data-condition]) > div > button");

  /** Before anything that changes what is saved. */
  function starting() {
    setNote(null);
    restored.current = null;
  }

  async function send(change: Edit, said?: string): Promise<boolean> {
    const place = shared ? placeOf(change, shared) : NEW_RULE;
    starting();
    const isDone = await saves.add(edit(change, said));
    if (isDone) undoPlace.current = place;
    return isDone;
  }

  /** Saves a setting of this profile alone, which the background code keeps no undo for. */
  async function prefer(prefs: Prefs, said?: string, before?: Prefs): Promise<boolean> {
    starting();
    hide();
    const isSaved = await saves.add(run(() => ({ do: "prefer", prefs }), ""));
    if (isSaved && said !== undefined) {
      setNote({ text: said, undo: before && (() => void prefer(before)) });
    }
    return isSaved;
  }

  function onListEdit(change: Edit) {
    handed.current = send(change);
    // A move is handed over without a close after it.
    queueMicrotask(() => (handed.current = null));
  }

  // The list closes its editor as soon as it hands over an edit, so the page waits for the answer,
  // and saves the open editor before another takes its place, to keep the draft if that fails.
  function onEditing(next: Editing, kind: Rule["when"] = "tab") {
    const sent = handed.current;
    handed.current = null;
    if (next === null) {
      const after = wanted.current;
      const leave = leaving.current;
      wanted.current = null;
      leaving.current = null;
      const close = () => {
        // An editor that went away with its pane must not close what has opened since.
        setOpen((current) => after ?? (current.kind === kind ? { kind, at: null } : current));
        leave?.();
      };
      if (!sent) close();
      else void sent.then((isSaved) => isSaved && close());
      return;
    }
    const asked = { kind, at: next };
    if (JSON.stringify(asked) === JSON.stringify(open)) return;
    const done = isEditor(editing) ? doneButton() : undefined;
    if (done) {
      wanted.current = asked;
      done.click();
    } else setOpen(asked);
  }

  function go(next: Pane, then?: () => void) {
    const move = () => {
      isFollowing.current = true;
      setPane(next);
      setOpen(CLOSED);
      setNote(null);
      hide();
      setExplaining(false);
      then?.();
    };
    const done = isEditor(editing) ? doneButton() : undefined;
    if (done) {
      leaving.current = move;
      done.click();
    } else move();
  }

  function undo(id: string) {
    const prefs = restored.current;
    const place = undoPlace.current;
    const done = doneButton();
    const target = done ?? find(place);
    const fallback = find(place === NEW_LINK_RULE ? NEW_LINK_RULE : NEW_RULE) ?? find("h2");
    (target ?? fallback)?.focus();
    // The row an undo brings back isn't there yet.
    returnTo.current = target ? null : place;
    restored.current = null;
    void saves.add(run(() => ({ do: "undo", id }), "")).then((isUndone) => {
      if (isUndone && prefs) void prefer(prefs);
    });
  }

  function turnLinks(on: boolean): Promise<boolean> {
    starting();
    const turn = () => run(() => ({ do: "links", on }), "");
    // Links turn on by themselves once the helper answers, so that one can't be dropped.
    return on ? saves.after(turn) : saves.add(turn());
  }

  function switchLinks(on: boolean): Promise<boolean> {
    return turnLinks(on).then((isSaved) => {
      if (isSaved) {
        const text = on ? "Link handling is on." : "Link handling is off.";
        setNote({ text, undo: () => void switchLinks(!on).then(() => setNote(null)) });
      }
      return isSaved;
    });
  }

  function clearClosed(count: number) {
    starting();
    const tabs = count === 1 ? "1 closed tab" : `${count.toLocaleString("en-GB")} closed tabs`;
    void saves.add(run(() => ({ do: "clear" }), `${tabs} cleared.`));
  }

  function save(current: Stored) {
    const url = URL.createObjectURL(new Blob([writeFile(current)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = FILE_NAME;
    link.click();
    // Chrome may still be reading it when the click returns.
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    hide();
    setNote({ text: `Saved to ${FILE_NAME}.` });
  }

  async function restore(file: File, current: Stored) {
    starting();
    hide();
    const saved = readFile(await file.text().catch(() => ""));
    if (!saved) {
      setNote({ text: "That isn’t a Layby settings file." });
      return;
    }
    const { shared: from, ...prefs } = saved;
    const before = { ask: current.ask ?? "card", findable: current.findable ?? true };
    if (!(await prefer(prefs))) return;
    const change: Edit = { type: "restore", shared: from };
    const said = "Rules and settings restored.";
    // An edit that changes nothing has no Undo of its own to carry the rest back.
    if (applyEdit(current.shared, change, 1) === current.shared) {
      setNote({ text: said, undo: () => void prefer(before) });
    } else if (await send(change, said)) restored.current = before;
  }

  function retry() {
    isRetrying.current = true;
    if (settings.status === "failed") settings.retry();
    if (view.status === "failed") view.retry();
  }

  useEffect(() => {
    // The second test stops a later render from opening it again.
    if (!address || !location.hash || !shared || view.status !== "ready") return;
    history.replaceState(null, "", location.pathname + location.search);
    const asked = new URLSearchParams(address.slice(1));
    if (paneFor(asked) === "links") find("[data-links]")?.focus();

    const added = asked.get("added");
    const id = asked.get("undo");
    if (added && /^\d+$/.test(added) && id) {
      undoPlace.current = NEW_RULE;
      restored.current = null;
      say(added === "1" ? "1 rule added." : `${added} rules added.`, id);
      return;
    }

    const rule = shared.rules.find(({ id }) => id === asked.get("rule"));
    const tab = view.open.find(({ key }) => key === asked.get("tab"));
    // The address is outside React, and opening may first have to press the open editor's Done.
    // oxlint-disable-next-line react/set-state-in-effect
    if (rule) onEditing({ rule: rule.id }, rule.when);
    else if (tab) onEditing({ from: tab.key });
  });

  // After the rule list's own effect, which moves the focus to a closed editor's row.
  useLayoutEffect(() => {
    if (isRetrying.current && (isReady || isFailed)) {
      isRetrying.current = false;
      find("h2")?.focus();
    }
    const back = returnTo.current && find(returnTo.current);
    if (back) {
      back.focus();
      returnTo.current = null;
    }
    if (wasEditing.current && editing === null && document.activeElement === document.body) {
      (find(newRuleOf(open.kind)) ?? find("h2"))?.focus();
    }
    wasEditing.current = isEditor(editing);
  });

  useLayoutEffect(() => {
    if (!isFollowing.current) return;
    isFollowing.current = false;
    if (document.activeElement === document.body) find("h2")?.focus();
  });

  const tabRules = shared?.rules.filter((rule) => rule.when !== "link").length;
  const health = healthOf(known);
  const menu: { id: Pane; icon: ReactNode; now?: string }[] = [
    {
      id: "closing",
      icon: <TimerOff size={16} aria-hidden="true" />,
      now: shared?.closesUnused === false ? "Off" : "",
    },
    { id: "rules", icon: <ListTree size={16} aria-hidden="true" />, now: tabRules?.toString() },
    {
      id: "links",
      icon: <Link2 size={16} aria-hidden="true" />,
      now: stored && !linksOn ? "Off" : "",
    },
    { id: "snooze", icon: <AlarmClock size={16} aria-hidden="true" /> },
    {
      id: "profiles",
      icon: <CircleUserRound size={16} aria-hidden="true" />,
      now:
        health === "working" ? String(known.others.length + 1) : health === "connecting" ? "" : "!",
    },
    { id: "more", icon: <Keyboard size={16} aria-hidden="true" /> },
  ];

  function content(
    { settings: stored, watch }: Extract<SettingsView, { status: "ready" }>,
    tabs: Extract<typeof view, { status: "ready" }>,
  ) {
    const { shared } = stored;
    const installed = { installedAt: stored.installedAt };
    const week = wouldHaveClosed({
      shared,
      linksOn,
      watch,
      installedAt: stored.installedAt,
      now: now(),
      open: tabs.open,
      snoozed: tabs.snoozed,
      duplicates: tabs.duplicates,
      currentTabId: tabs.currentTabId,
    });

    const rulesOf = (kind: Rule["when"], rest?: ReactNode) => (
      <RuleList
        kind={kind}
        shared={shared}
        tabs={tabs.open}
        closed={closed}
        editing={editingIn(kind)}
        editorOnly={kind === "link" && !linksOn}
        onEditing={(next) => onEditing(next, kind)}
        onEdit={onListEdit}
        profiles={kind === "link" ? named : undefined}
        rest={rest}
      />
    );

    switch (pane) {
      case "closing":
        return (
          <ClosingPane
            shared={shared}
            waiting={week && { starts: week.starts, count: week.tabs.length }}
            now={now()}
            access={access}
            isExplaining={isExplaining}
            onExplaining={setExplaining}
            onAllowed={() => {
              hide();
              setNote({ text: "Layby looks for typed text now." });
            }}
            onStart={() =>
              void prefer({ installedAt: now() - FIRST_WEEK }, "Closing has started.", installed)
            }
            onSwitch={(change, said) => void send({ type: "switches", ...change }, said)}
            onLimits={(change, said) => void send({ type: "limits", ...change }, said)}
            onRules={() => go("rules")}
          />
        );
      case "rules":
        return (
          <>
            <PaneHead
              title={NAMES.rules}
              buttons={
                <>
                  <Button
                    onClick={() =>
                      void openWelcome().catch(() => {
                        setNote(null);
                        say("Couldn’t open suggestions. Try again.");
                      })
                    }
                  >
                    Suggest rules
                  </Button>
                  <span data-new>
                    <Button
                      icon={<Plus size={16} aria-hidden="true" />}
                      onClick={() => onEditing("start")}
                    >
                      New tab rule
                    </Button>
                  </span>
                </>
              }
            />
            <Lead>If two rules disagree, the higher one wins.</Lead>
            <div data-tabs>
              <Section title="Tabs" action={<Scope>{EVERY_PROFILE}</Scope>}>
                {rulesOf("tab", <AnyOtherTab shared={shared} onChange={() => go("closing")} />)}
                <div className={css.join} data-links-join>
                  <Rows>
                    <Row title="Links join the group of the tab that opened them">
                      {(id) => (
                        <Switch
                          labelledBy={id}
                          on={shared.linksJoinGroup}
                          onChange={(on) =>
                            void send(
                              { type: "links-join", on },
                              on ? "Links join the group." : "Links stay out of groups.",
                            )
                          }
                        />
                      )}
                    </Row>
                  </Rows>
                </div>
              </Section>
            </div>
            <div data-order>
              <Section
                title="Tab order"
                note="Drag to reorder, or use the arrow keys. Dragging a group in the tab bar works too."
              >
                <OrderChips
                  order={shared.order}
                  groups={shared.groups}
                  onMove={(id, before) =>
                    void send({ type: "move-chip", id, before }, "Order saved.")
                  }
                />
              </Section>
            </div>
          </>
        );
      case "links": {
        const asks = stored.ask ?? "card";
        const other = shared.otherLink ?? "last";
        const profileOptions = [
          { value: "last", text: "the profile you used last" },
          ...(named ?? []).map(({ id, name }) => ({
            value: id,
            text: id === profileId ? "this profile" : name,
          })),
        ];
        if (!profileOptions.some(({ value }) => value === other)) {
          profileOptions.push({ value: other, text: "another profile" });
        }
        const otherName = (value: string) =>
          profileOptions.find((option) => option.value === value)!.text;
        return (
          <>
            <PaneHead title={NAMES.links} />
            <Lead>For links you click in other apps, such as chat and email.</Lead>
            <LinksSection
              linksOn={linksOn}
              helper={known.helper}
              setup={linksSetup}
              install={INSTALL}
              onSetup={setLinksSetup}
              onLinks={switchLinks}
            >
              <Row
                title="Ask “Wrong profile?”"
                note={
                  asks === "card" && access === false ? (
                    <>
                      Shows on Layby’s icon until you allow website access.{" "}
                      <LinkButton onClick={() => go("closing", () => setExplaining(true))}>
                        Allow
                      </LinkButton>
                    </>
                  ) : other === "last" ? (
                    "When no rule covers a link."
                  ) : (
                    "Only when this profile can’t open the page, because other links have a home."
                  )
                }
              >
                {() => (
                  <Select
                    label="Ask “Wrong profile?”"
                    value={asks}
                    options={[
                      { value: "card", text: "on the page" },
                      { value: "icon", text: "on Layby’s icon" },
                      { value: "never", text: "never" },
                    ]}
                    onChange={(value) => void prefer({ ask: value }, "Saved.", { ask: asks })}
                  />
                )}
              </Row>
            </LinksSection>
            {linksOn ? (
              <div data-link-rules>
                <Section
                  title="Link rules"
                  action={
                    <div className={css.ruleActions}>
                      <Scope>{EVERY_PROFILE}</Scope>
                      {named && (
                        <span data-new-link>
                          <Button
                            icon={<Plus size={16} aria-hidden="true" />}
                            onClick={() => onEditing({ from: "" }, "link")}
                          >
                            New link rule
                          </Button>
                        </span>
                      )}
                    </div>
                  }
                >
                  {rulesOf(
                    "link",
                    named && (
                      <>
                        <span>Any other link</span>
                        <ArrowRight size={16} aria-hidden="true" />
                        <span>
                          <label className={css.otherLink}>
                            opens in
                            <Select
                              label="Any other link opens in"
                              value={other}
                              options={profileOptions}
                              onChange={(value) =>
                                void send(
                                  { type: "other-link", profile: value === "last" ? null : value },
                                  value === "last"
                                    ? "Other links open in the profile you used last."
                                    : `Other links open in ${otherName(value)}.`,
                                )
                              }
                            />
                          </label>
                        </span>
                        <small />
                      </>
                    ),
                  )}
                </Section>
              </div>
            ) : (
              // A receiving profile can save a rule even with link handling off here.
              isEditor(editingIn("link")) && <div data-link-rules>{rulesOf("link")}</div>
            )}
          </>
        );
      }
      case "snooze":
        return (
          <SnoozePane
            times={shared.snooze}
            now={new Date(now())}
            onChange={(name, hour, said) =>
              void send({ type: "snooze-times", times: { [name]: hour } }, said)
            }
          />
        );
      case "profiles": {
        const findable = stored.findable ?? true;
        return (
          <ProfilesPane
            view={known}
            findable={findable}
            laybyVersion={laybyVersion()}
            onFindable={(on) =>
              void prefer(
                { findable: on },
                on ? "Other profiles can find these tabs." : "This profile’s tabs are hidden.",
                { findable },
              )
            }
            onRetry={() => void ask({ do: "connect" })}
          />
        );
      }
      case "more":
        return (
          <MorePane
            laybyVersion={laybyVersion()}
            alike={profilesAlike(known)}
            closedCount={tabs.closedCount}
            onClear={() => clearClosed(tabs.closedCount)}
            onSave={() => save(stored)}
            onRestore={(file) => void restore(file, stored)}
            onFailed={(words) => {
              setNote(null);
              say(words);
            }}
          />
        );
    }
  }

  return (
    <main ref={page} className={css.sheet} data-settings={pane}>
      <div className={css.side}>
        <Brand />
        <nav className={css.nav} aria-label="Settings">
          {menu.map(({ id, icon, now }) => (
            <button
              key={id}
              type="button"
              aria-current={id === pane ? "page" : undefined}
              onClick={() => go(id)}
            >
              {icon}
              <span>{NAMES[id]}</span>
              <small>{isReady ? now : ""}</small>
            </button>
          ))}
        </nav>
      </div>
      <div className={css.pane}>
        {isFailed ? (
          <>
            <PaneHead title={NAMES[pane]} />
            <div className={css.failed}>
              <p role="alert">Layby couldn’t read your rules.</p>
              <Button onClick={retry}>Try again</Button>
            </div>
          </>
        ) : (
          settings.status === "ready" && view.status === "ready" && content(settings, view)
        )}
        {note ? (
          <div className={css.message}>
            <Message text={note.text} onUndo={note.undo} />
          </div>
        ) : shown ? (
          <div className={css.message}>
            <Message
              text={shown.text}
              onUndo={shown.undo === null ? undefined : () => undo(shown.undo!)}
            />
          </div>
        ) : (
          <div className={css.end} />
        )}
      </div>
    </main>
  );
}
