import type { Edit, Rule, Shared } from "@layby/shared";
import { Plus } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { ask } from "../../chrome/messages";
import { openWelcome } from "../../chrome/pages";
import { LinksSection } from "../../features/links/LinksSection";
import { type LinksSetup, linksSetupFrom, saveQueue } from "../../features/links/links-step";
import { OrderChips } from "../../features/order/OrderChips";
import { AnyOtherTab } from "../../features/rules/AnyOtherTab";
import { type Editing, RuleList } from "../../features/rules/RuleList";
import { SharingLine } from "../../features/rules/SharingLine";
import { useProfiles } from "../../profiles/useProfiles";
import { useAction } from "../../tabs/useAction";
import { useSettings } from "../../tabs/useSettings";
import { useClosedTabs, useTabs } from "../../tabs/useTabs";
import { Button } from "../../ui/Button";
import { Message } from "../../ui/Message";
import { Section } from "../../ui/Section";
import css from "./RulesPage.module.css";

function onHashChange(listener: () => void): () => void {
  window.addEventListener("hashchange", listener);
  return () => window.removeEventListener("hashchange", listener);
}

const isEditor = (editing: Editing) => editing !== null && editing !== "start";

/** Which rule list has something open, so that only that one shows it. */
type Open = { kind: Rule["when"]; at: Editing };

const NEW_RULE = "[data-new] button";
const NEW_LINK_RULE = "[data-new-link] button";
const newRuleOf = (kind: Rule["when"]) => (kind === "link" ? NEW_LINK_RULE : NEW_RULE);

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
      return '[aria-label="Dormant after"]';
    case "links-join":
      return "input[type=checkbox]";
    case "pin-site":
      return NEW_RULE;
    case "batch": {
      const main = edit.edits.find(({ type }) => type === "save-rule" || type === "delete-rule");
      return main ? placeOf(main, shared) : NEW_RULE;
    }
  }
}

export function RulesPage() {
  const settings = useSettings();
  const view = useTabs();
  const profiles = useProfiles();
  // While the helper is being tried it has no answer, so the last one stays up.
  const [settled, setSettled] = useState(profiles);
  if (profiles.helper !== "connecting" && profiles !== settled) setSettled(profiles);
  const known = profiles.helper === "connecting" ? settled : profiles;
  const [open, setOpen] = useState<Open>({ kind: "tab", at: null });
  const editing = open.at;
  const editingIn = (kind: Rule["when"]) => (open.kind === kind ? open.at : null);
  const closed = useClosedTabs(isEditor(editing), { optional: true });
  const { shown, run, edit, say } = useAction();
  const [saves] = useState(saveQueue);
  const address = useSyncExternalStore(onHashChange, () => location.hash);
  const [seenAddress, setSeenAddress] = useState("");
  const [linksSetup, setLinksSetup] = useState<LinksSetup>(null);
  if (address !== seenAddress) {
    setSeenAddress(address);
    const setup = linksSetupFrom(new URLSearchParams(address.slice(1)));
    if (setup) setLinksSetup(setup);
  }

  const page = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  /** The edit the rule list has just handed over, until it says whether to close. */
  const handed = useRef<Promise<boolean> | null>(null);
  /** What to open once the open editor has saved. */
  const wanted = useRef<Open | null>(null);
  const undoPlace = useRef("");
  const returnTo = useRef<string | null>(null);
  const wasEditing = useRef(false);
  const isRetrying = useRef(false);

  const shared = settings.status === "ready" ? settings.settings.shared : null;
  const isReady = shared !== null && view.status === "ready";
  const isFailed = settings.status === "failed" || view.status === "failed";

  const profileId = settings.status === "ready" ? settings.settings.profileId : undefined;
  const linksOn = settings.status === "ready" && settings.settings.linksOn === true;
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
    find(":is([data-tabs], [data-links]) li > div:has([data-condition]) > div > button");

  async function send(change: Edit): Promise<boolean> {
    const place = shared ? placeOf(change, shared) : NEW_RULE;
    const isDone = await saves.add(edit(change));
    if (isDone) undoPlace.current = place;
    return isDone;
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
      const after = wanted.current ?? { kind, at: null };
      wanted.current = null;
      if (!sent) setOpen(after);
      else void sent.then((isSaved) => isSaved && setOpen(after));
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

  function undo(id: string) {
    const place = undoPlace.current;
    const done = doneButton();
    const target = done ?? find(place);
    (target ?? find(place === NEW_LINK_RULE ? NEW_LINK_RULE : NEW_RULE))?.focus();
    // The row an undo brings back isn't there yet.
    returnTo.current = target ? null : place;
    void saves.add(run(() => ({ do: "undo", id }), ""));
  }

  function turnLinks(on: boolean): Promise<boolean> {
    const turn = () => run(() => ({ do: "links", on }), "");
    // Links turn on by themselves once the helper answers, so that one can't be dropped.
    return on ? saves.after(turn) : saves.add(turn());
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
    if (linksSetupFrom(asked)) find("[data-links]")?.focus();

    const added = asked.get("added");
    const id = asked.get("undo");
    if (added && /^\d+$/.test(added) && id) {
      undoPlace.current = NEW_RULE;
      say(added === "1" ? "1 rule added." : `${added} rules added.`, id);
      return;
    }

    const rule = shared.rules.find(({ id }) => id === asked.get("rule"));
    const tab = view.open.find(({ key }) => key === asked.get("tab"));
    if (rule) onEditing({ rule: rule.id }, rule.when);
    else if (tab) onEditing({ from: tab.key });
  });

  // After the rule list's own effect, which moves the focus to a closed editor's row.
  useLayoutEffect(() => {
    if (isRetrying.current && (isReady || isFailed)) {
      isRetrying.current = false;
      heading.current?.focus();
    }
    const back = returnTo.current && find(returnTo.current);
    if (back) {
      back.focus();
      returnTo.current = null;
    }
    if (wasEditing.current && editing === null && document.activeElement === document.body) {
      (find(newRuleOf(open.kind)) ?? find("[data-links]"))?.focus();
    }
    wasEditing.current = isEditor(editing);
  });

  const linkRules = shared && view.status === "ready" && (
    <RuleList
      kind="link"
      shared={shared}
      tabs={view.open}
      closed={closed}
      editing={editingIn("link")}
      editorOnly={!linksOn}
      onEditing={(next) => onEditing(next, "link")}
      onEdit={onListEdit}
      profiles={named}
    />
  );

  return (
    <main ref={page} className={css.page} data-rules>
      <header className={css.header}>
        <h1 ref={heading} className={css.title} tabIndex={-1}>
          Rules
        </h1>
        {isReady && (
          <Button
            onClick={() =>
              void openWelcome().catch(() => say("Couldn’t open suggestions. Try again."))
            }
          >
            Suggest rules
          </Button>
        )}
      </header>
      {isFailed ? (
        <div className={css.failed}>
          <p role="alert">Layby couldn’t read your rules.</p>
          <Button onClick={retry}>Try again</Button>
        </div>
      ) : (
        shared &&
        view.status === "ready" && (
          <>
            <p className={css.lead}>If two rules disagree, the higher one wins.</p>
            <SharingLine profiles={profiles} onRetry={() => void ask({ do: "connect" })} />
            <LinksSection
              linksOn={linksOn}
              helper={known.helper}
              setup={linksSetup}
              onSetup={setLinksSetup}
              onLinks={turnLinks}
              onNewRule={named && (() => onEditing({ from: "" }, "link"))}
            >
              {linkRules}
            </LinksSection>
            {/* A receiving profile can save a rule even with link handling off here. */}
            {!linksOn && isEditor(editingIn("link")) && <div data-links>{linkRules}</div>}
            <div data-tabs>
              <Section
                title="Tabs"
                action={
                  <span data-new>
                    <Button
                      icon={<Plus size={16} aria-hidden="true" />}
                      onClick={() => onEditing("start")}
                    >
                      New tab rule
                    </Button>
                  </span>
                }
              >
                <RuleList
                  kind="tab"
                  shared={shared}
                  tabs={view.open}
                  closed={closed}
                  editing={editingIn("tab")}
                  onEditing={(next) => onEditing(next)}
                  onEdit={onListEdit}
                  rest={
                    <AnyOtherTab
                      shared={shared}
                      tabs={view.open}
                      onEdit={(one) => void send(one)}
                    />
                  }
                />
                <label className={css.check}>
                  <input
                    type="checkbox"
                    checked={shared.linksJoinGroup}
                    onChange={(event) =>
                      void send({ type: "links-join", on: event.target.checked })
                    }
                  />
                  Links join the group of the tab that opened them
                </label>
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
                  onMove={(id, before) => void send({ type: "move-chip", id, before })}
                />
              </Section>
            </div>
          </>
        )
      )}
      {shown && (
        <div className={css.message}>
          <Message
            text={shown.text}
            onUndo={shown.undo === null ? undefined : () => undo(shown.undo!)}
          />
        </div>
      )}
    </main>
  );
}
