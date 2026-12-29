import {
  applyEdit,
  isEmptyRule,
  readRules,
  type Edit,
  type Rule,
  type Shared,
} from "@layby/shared";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import type { OtherName } from "../../tabs/messages";
import type { ClosedTab, OpenTab } from "../../tabs/saved-tab";
import { blankDraft, draftFromTab, type Draft } from "./draft";
import { RuleEditor } from "./RuleEditor";
import css from "./RuleList.module.css";
import { RuleSentence } from "./RuleSentence";
import { StartFromTab } from "./StartFromTab";

/** A rule's id, or a tab's key for a new rule. An empty key starts a blank one. */
export type Editing = { rule: string } | { from: string } | "start" | null;

const opened = (editing: Editing) => JSON.stringify(editing);

/** The edits that keep what the editor holds. An empty rule is dropped. */
function editsFor(draft: Draft, shared: Shared): Edit[] {
  const { rule, group } = draft;
  const stored = shared.rules.find(({ id }) => id === rule.id);
  const rename = (id: string, name: string): Edit => ({ type: "rename-group", id, name });
  // Leaves out those that wouldn't change anything, or whose name is refused.
  const renamed = (draft.renamed ?? []).filter(
    ({ id, name }) => applyEdit(shared, rename(id, name), 0) !== shared,
  );
  // Each gives up its old name before the save, so a name handed on doesn't join two groups.
  const freeing = renamed.map(({ id }) => rename(id, `\0${id}`));
  const freed = applyEdit(shared, { type: "batch", edits: freeing }, 0);
  let made = group && !shared.groups.some(({ id }) => id === group.id) ? group : undefined;
  const then = { ...rule.then };
  // A new group with no name, or Layby's own, is refused. The rule keeps the group it had.
  if (made && applyEdit(freed, { type: "save-rule", rule, group: made }, 0) === freed) {
    made = undefined;
    then.group = stored?.then.group;
  }
  if (!made && !shared.groups.some(({ id }) => id === then.group)) delete then.group;
  if (then.group === undefined) delete then.group;
  const saved = { ...rule, then };

  const edits: Edit[] = [];
  if (!isEmptyRule(saved)) edits.push({ type: "save-rule", rule: saved, group: made });
  else if (stored) edits.push({ type: "delete-rule", id: rule.id });
  // New names come after the save, because a taken one removes the id the rule was saved with.
  return [...freeing, ...edits, ...renamed.map(({ id, name }) => rename(id, name))];
}

export function RuleList(props: {
  kind: "tab" | "link";
  shared: Shared;
  tabs: OpenTab[];
  /** Newest first, and null while it isn't known. */
  closed: ClosedTab[] | null;
  editing: Editing;
  editorOnly?: boolean;
  onEditing: (next: Editing) => void;
  onEdit: (edit: Edit) => void;
  /** The row for everything no rule covers. */
  rest?: ReactNode;
  /** This profile first, named "This profile". Missing: no link rules can be written. */
  profiles?: OtherName[];
}) {
  const { shared, tabs, closed, editing } = props;
  const rules = shared.rules.filter((rule) => rule.when === props.kind);
  const read = readRules(shared);
  const list = useRef<HTMLDivElement>(null);
  const refocus = useRef<string | null>(null);
  // An editor saves as it goes away, after this list has moved on to other props.
  const latest = useRef(props);

  useLayoutEffect(() => {
    latest.current = props;
    if (editing !== null || refocus.current === null) return;
    const row = [...(list.current?.querySelectorAll<HTMLElement>("[data-rule]") ?? [])].find(
      (one) => one.dataset.rule === refocus.current,
    );
    if (!row) return;
    row.focus();
    refocus.current = null;
  });

  function close(from: Editing, focus: string | undefined) {
    // Opening something else also closes this editor, and must not be undone here.
    if (opened(latest.current.editing) !== opened(from)) return;
    refocus.current = focus ?? null;
    latest.current.onEditing(null);
  }

  /** The row to focus when a rule leaves the list. */
  function neighbour(id: string) {
    const at = rules.findIndex((rule) => rule.id === id);
    return (rules[at + 1] ?? rules[at - 1])?.id;
  }

  /** Saves nothing, because the rule may have a newer change from another window or profile. */
  function leave(id: string, from: Editing) {
    close(from, rules.some((rule) => rule.id === id) ? id : neighbour(id));
  }

  function done(draft: Draft, from: Editing) {
    const edits = editsFor(draft, latest.current.shared);
    const [first, ...more] = edits;
    if (first) latest.current.onEdit(more.length > 0 ? { type: "batch", edits } : first);
    const isAdded = edits.some((edit) => edit.type === "save-rule");
    const dropped = edits.some((edit) => edit.type === "delete-rule") || (draft.isNew && !isAdded);
    close(from, dropped ? neighbour(draft.rule.id) : draft.rule.id);
  }

  function remove(draft: Draft, from: Editing) {
    // Not only this list's kind: the open rule's kind can change underneath its editor.
    if (latest.current.shared.rules.some(({ id }) => id === draft.rule.id)) {
      latest.current.onEdit({ type: "delete-rule", id: draft.rule.id });
    }
    close(from, neighbour(draft.rule.id));
  }

  const editor = (draft: Draft, key: string) => (
    <RuleEditor
      key={key}
      draft={draft}
      shared={shared}
      tabs={tabs}
      closed={closed}
      profiles={props.profiles}
      onDone={(next) => (next ? done(next, editing) : leave(draft.rule.id, editing))}
      onDelete={() => remove(draft, editing)}
      onMove={(by) => props.onEdit({ type: "move-rule", id: draft.rule.id, by })}
    />
  );

  let added: ReactNode = null;
  if (editing !== null && editing !== "start" && "from" in editing) {
    const id = crypto.randomUUID();
    const key = `new:${editing.from}`;
    if (props.kind === "link") {
      const firstProfile = props.profiles?.[0]?.id;
      if (firstProfile !== undefined) added = editor(blankDraft(id, firstProfile), key);
    } else {
      const tab = tabs.find(({ key: tabKey }) => tabKey === editing.from);
      added = editor(tab ? draftFromTab(tab.url, id) : blankDraft(id), key);
    }
  }
  const open = editing !== null && editing !== "start" && "rule" in editing ? editing.rule : null;

  // The open rule as last seen, so that deleting it in another window keeps the editor.
  const [held, setHeld] = useState<{ rule: Rule; at: number } | null>(null);
  const at = rules.findIndex(({ id }) => id === open);
  const found = rules[at];
  if (found && (held?.rule !== found || held.at !== at)) setHeld({ rule: found, at });
  if (held && held.rule.id !== open) setHeld(null);
  const gone = !found && held?.rule.id === open ? held : null;
  const listed = gone ? rules.toSpliced(gone.at, 0, gone.rule) : rules;

  return (
    <div ref={list}>
      {props.kind === "tab" && editing === "start" && (
        <StartFromTab
          shared={shared}
          tabs={tabs}
          onPick={(key) => props.onEditing({ from: key })}
          onBlank={() => props.onEditing({ from: "" })}
          onCancel={() => props.onEditing(null)}
        />
      )}
      <ul className={css.list}>
        {added && <li key="new">{added}</li>}
        {listed.map((rule) => {
          if (props.editorOnly && rule.id !== open) return null;
          const count =
            props.kind === "link" && props.profiles
              ? 0
              : tabs.filter((tab) => read.matches(rule.id, tab)).length;
          return (
            <li key={rule.id}>
              {rule.id === open ? (
                editor({ rule, isNew: false }, rule.id)
              ) : (
                <button
                  type="button"
                  className={css.row}
                  data-rule={rule.id}
                  onClick={() => props.onEditing({ rule: rule.id })}
                >
                  <RuleSentence rule={rule} groups={shared.groups} profiles={props.profiles} />
                  <small className={css.count}>{count > 0 ? `${count} open` : ""}</small>
                </button>
              )}
            </li>
          );
        })}
        {props.rest != null && <li className={css.rest}>{props.rest}</li>}
      </ul>
    </div>
  );
}
