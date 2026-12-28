import { LIMITS, readPattern, shownAddress, type Condition, type Shared } from "@layby/shared";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useDeferredValue, useEffect, useLayoutEffect, useRef, useState } from "react";
import { faviconUrl } from "../../chrome/favicon";
import type { OtherName } from "../../tabs/messages";
import type { ClosedTab, OpenTab } from "../../tabs/saved-tab";
import { Button } from "../../ui/Button";
import { Select } from "../../ui/Select";
import { TabRow } from "../../ui/TabRow";
import { TextInput } from "../../ui/TextInput";
import {
  addAction,
  addCondition,
  changeAction,
  changeCondition,
  changeKind,
  chooseGroup,
  isUntouched,
  nameGroup,
  openActions,
  partsOf,
  removeAction,
  removeCondition,
  renameGroup,
  togglePart,
  type Draft,
} from "./draft";
import { matchesOf } from "./matches";
import css from "./RuleEditor.module.css";
import { ACTION_WORDS, CONDITION_WORDS, GONE_PROFILE, profileOptions } from "./words";

const LOOKS = Object.entries(CONDITION_WORDS).map(([value, { words }]) => ({
  value: value as Condition["look"],
  text: words,
}));
const isTitle = (look: Condition["look"]) => look === "title" || look === "title-regex";

/** A saved link rule may still look at the title, so its own choice stays, marked. */
const linkLooks = (current: Condition["look"]) =>
  LOOKS.filter(({ value }) => !isTitle(value) || value === current).map(({ value, text }) => ({
    value,
    text: isTitle(value) ? `${text} (not for links)` : text,
  }));

const NEW_GROUP = "+";

type Action = keyof typeof ACTION_WORDS;

const capitalised = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function Problem(props: { condition: Condition }) {
  const { look, value } = props.condition;
  if (!look.endsWith("-regex") || !value.trim()) return null;
  const pattern = readPattern(value.trim());
  if (pattern.ok) return null;
  return (
    <small className={css.bad} role="status">
      {pattern.why === "unfinished"
        ? "Unfinished pattern. It matches nothing until it’s complete."
        : "Layby can’t use this kind of pattern. Look-ahead and \\1 don’t work here."}
    </small>
  );
}

function Matches(props: {
  draft: Draft;
  shared: Shared;
  tabs: OpenTab[];
  closed: ClosedTab[] | null;
}) {
  const found = matchesOf(props.draft, props.shared, props.tabs, props.closed);
  return (
    <div className={css.matches}>
      <h3 className={css.matchesTitle}>Matches</h3>
      {found.length === 0 ? (
        <p className={css.none}>No tabs yet. Matches appear here as you type.</p>
      ) : (
        <ul className={css.found}>
          {found.map(({ key, url, title, state }) => (
            <TabRow
              key={key}
              icon={faviconUrl(url)}
              title={title || shownAddress(url)}
              titleText={title || shownAddress(url)}
              value={state}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

export function RuleEditor(props: {
  draft: Draft;
  shared: Shared;
  tabs: OpenTab[];
  closed: ClosedTab[] | null;
  /** `draft` is null when nothing was changed. */
  onDone: (draft: Draft | null) => void;
  onDelete: () => void;
  onMove: (by: -1 | 1) => void;
  /** This profile first, named "This profile". Missing: no link rules can be written. */
  profiles?: OtherName[];
}) {
  const { shared } = props;
  const [initial] = useState(props.draft);
  const [openedGroups] = useState(props.shared.groups);
  const [draft, setDraft] = useState(initial);
  // Conditions whose address is typed as text rather than pressed in parts.
  const [typing, setTyping] = useState<number[]>([]);
  const [naming, setNaming] = useState(false);
  const deferred = useDeferredValue(draft);
  const { rule } = draft;
  const profiles = props.profiles ?? [];
  const firstProfile = profiles[0]?.id;
  const canChooseProfile = firstProfile !== undefined;

  const root = useRef<HTMLDivElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const groupName = useRef<HTMLSpanElement>(null);
  const moved = useRef<-1 | 1 | null>(null);
  const finished = useRef(false);
  const mounted = useRef(false);
  const unsaved = useRef<() => void>(() => {});
  /** What to focus once the control just pressed has gone, as a selector inside the editor. */
  const next = useRef<string | null>(null);

  const same = shared.rules.filter((other) => other.when === rule.when);
  const at = same.findIndex(({ id }) => id === rule.id);
  const isGone = !draft.isNew && !shared.rules.some(({ id }) => id === rule.id);

  function update(changed: Draft) {
    finished.current = false;
    setDraft(changed);
  }

  function handOver() {
    props.onDone(isUntouched(draft, initial, [...openedGroups, ...shared.groups]) ? null : draft);
  }

  function done() {
    finished.current = true;
    handOver();
  }

  useLayoutEffect(() => {
    unsaved.current = () => {
      if (!finished.current && (draft.isNew || draft !== initial)) handOver();
    };
  });

  // Opening another rule takes this editor away, which counts as Done.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // Development mounts twice in a row, so only a removal that lasts saves.
      queueMicrotask(() => {
        if (!mounted.current) unsaved.current();
      });
    };
  }, []);

  useEffect(() => {
    const first =
      initial.isNew && initial.rule.when === "link"
        ? '[data-condition="0"] input[type="text"]'
        : "button, input";
    root.current?.querySelector<HTMLElement>(first)?.focus();
  }, [initial]);

  useEffect(() => {
    if (naming) groupName.current?.querySelector("input")?.select();
  }, [naming]);

  // Deleted in another window with nothing changed here, so there is nothing to keep open.
  useEffect(() => {
    if (!isGone || finished.current || draft !== initial) return;
    finished.current = true;
    props.onDelete();
  });

  // A control that goes away leaves focus on the page, where typing and Escape do nothing.
  useLayoutEffect(() => {
    if (next.current === null) return;
    root.current?.querySelector<HTMLElement>(next.current)?.focus();
    next.current = null;
  });

  // Reordering moves the editor in the page, which drops the focus.
  useLayoutEffect(() => {
    const by = moved.current;
    if (by === null) return;
    moved.current = null;
    const [, up, down] = foot.current!.querySelectorAll("button");
    const [pressed, other] = by < 0 ? [up, down] : [down, up];
    (pressed!.disabled ? other : pressed)!.focus();
  }, [at]);

  function move(by: -1 | 1) {
    moved.current = by;
    props.onMove(by);
  }

  const renamed = draft.renamed ?? [];
  const groups = shared.groups.map((group) => renamed.find(({ id }) => id === group.id) ?? group);
  if (draft.group?.name.trim()) groups.push(draft.group);
  const chosen = draft.group ?? groups.find(({ id }) => id === rule.then.group);
  const reserved = /^Dormant( \d+)?$/.test(chosen?.name.trim() ?? "");

  function settleName() {
    setNaming(false);
    if (!chosen) return;
    const name = chosen.name.trim();
    if (!draft.group) {
      if (!name || reserved) {
        update({ ...draft, renamed: renamed.filter(({ id }) => id !== chosen.id) });
      }
      return;
    }
    const taken = groups.find((group) => group !== draft.group && group.name.trim() === name);
    if (taken) update(chooseGroup(draft, taken.id, shared.groups));
    else if (!name || reserved) update(addAction(removeAction(draft, "group"), "group"));
  }

  function control(action: Action) {
    const { then } = rule;
    if (action === "profile") {
      return (
        <Select
          label="Profile"
          value={profiles.find(({ id }) => id === then.profile)?.id ?? null}
          placeholder={GONE_PROFILE}
          options={profileOptions(profiles)}
          onChange={(profile) => update(changeAction(draft, { profile }))}
        />
      );
    }
    if (action === "group") {
      return naming ? (
        <>
          <span ref={groupName} className={css.group}>
            {chosen && (
              <span
                className={css.dot}
                style={{ background: `var(--group-${chosen.color})` }}
                aria-hidden="true"
              />
            )}
            <TextInput
              label="Group name"
              placeholder="Name"
              value={chosen?.name ?? ""}
              onChange={(name) => update(nameGroup(draft, name))}
            />
          </span>
          <button
            type="button"
            className={css.link}
            onClick={() => {
              next.current = "[data-group] button";
              settleName();
            }}
          >
            Choose from list
          </button>
        </>
      ) : (
        <>
          <span className={css.group} data-group>
            <Select
              label="Group"
              placeholder="Choose a group"
              value={chosen?.id ?? null}
              options={[
                ...groups.map(({ id, name, color }) => ({ value: id, text: name, color })),
                { value: NEW_GROUP, text: "New group…" },
              ]}
              onChange={(id) => {
                if (id !== NEW_GROUP) return update(chooseGroup(draft, id, shared.groups));
                update(chooseGroup(draft, crypto.randomUUID(), shared.groups));
                setNaming(true);
              }}
            />
          </span>
          {chosen && (
            <button
              type="button"
              className={css.link}
              onClick={() => {
                update(renameGroup(draft, shared.groups));
                setNaming(true);
              }}
            >
              Rename
            </button>
          )}
        </>
      );
    }
    if (action === "close") {
      return (
        <>
          <Select
            label="Time unused"
            value={String(then.close)}
            options={LIMITS.map((ms) => ({
              value: String(ms),
              text: ACTION_WORDS.close.length(ms),
            }))}
            onChange={(ms) => update(changeAction(draft, { close: Number(ms) }))}
          />
          <span>unused</span>
        </>
      );
    }
    if (action === "place") {
      return (
        <>
          <Select
            label="Where"
            value={then.place!}
            options={[
              { value: "start", text: "start" },
              { value: "end", text: "end" },
            ]}
            onChange={(place) => update(changeAction(draft, { place }))}
          />
          <span>of {then.group === undefined ? "the tab bar" : "its group"}</span>
        </>
      );
    }
    return null;
  }

  const actions: Action[] = [];
  if (canChooseProfile && rule.when === "link" && rule.then.profile !== undefined) {
    actions.push("profile");
  }
  if (rule.then.group !== undefined) actions.push("group");
  if (rule.then.pin) actions.push("pin");
  if (rule.then.place !== undefined) actions.push("place");
  if (rule.then.close !== undefined) actions.push(rule.then.close === null ? "keep" : "close");
  const more = openActions(rule, canChooseProfile);

  return (
    <div
      ref={root}
      className={`${css.card} ${css.editor}`}
      onKeyDown={(event) => {
        const target = event.target as HTMLElement;
        // An open dropdown is drawn outside the editor, and its keys are its own.
        if (!event.currentTarget.contains(target) || event.nativeEvent.isComposing) return;
        const enter = event.key === "Enter" && target instanceof HTMLInputElement;
        if (!enter && event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        done();
      }}
    >
      <div>
        <div className={canChooseProfile ? `${css.line} ${css.start}` : css.line}>
          <span className={css.when}>When</span>
          {canChooseProfile ? (
            <>
              <span>I open</span>
              <Select
                label="What starts this rule"
                value={rule.when}
                options={[
                  { value: "tab", text: "a tab" },
                  { value: "link", text: "a link from another app" },
                ]}
                onChange={(when) => update(changeKind(draft, when, firstProfile))}
              />
            </>
          ) : (
            <span>I open a tab</span>
          )}
        </div>
        {rule.conditions.map((condition, i) => {
          const parts = typing.includes(i) ? null : partsOf(condition);
          const { words, placeholder } = CONDITION_WORDS[condition.look];
          return (
            <div className={css.line} key={i} data-condition={i}>
              {i === 0 ? (
                <span className={css.word}>where</span>
              ) : (
                <span className={css.join}>
                  <Select
                    label="And or or"
                    value={rule.any ? "or" : "and"}
                    options={[
                      { value: "and", text: "and" },
                      { value: "or", text: "or" },
                    ]}
                    onChange={(join) => update({ ...draft, rule: { ...rule, any: join === "or" } })}
                  />
                </span>
              )}
              <span className={css.look}>
                <Select
                  label="What to look at"
                  value={condition.look}
                  options={rule.when === "link" ? linkLooks(condition.look) : LOOKS}
                  onChange={(look) => update(changeCondition(draft, i, { look }))}
                />
              </span>
              {parts ? (
                <>
                  <span
                    className={css.parts}
                    role="group"
                    aria-label="Address parts. Press one to match anything there."
                  >
                    {parts.map((part, j) => (
                      <span className={css.partWrap} key={j}>
                        {j > 0 && <span className={css.slash}>/</span>}
                        {part.text && (
                          <button
                            type="button"
                            className={css.part}
                            aria-pressed={part.any}
                            title={
                              part.any
                                ? `Was ${part.text}. Click to match it exactly`
                                : "Click to match anything here"
                            }
                            onClick={() => update(togglePart(draft, i, j))}
                          >
                            {part.any ? "anything" : part.text}
                          </button>
                        )}
                      </span>
                    ))}
                  </span>
                  <button
                    type="button"
                    className={css.link}
                    onClick={() => {
                      // A dropdown has a hidden input of its own, ahead of the text box.
                      next.current = `[data-condition="${i}"] input[type="text"]`;
                      setTyping([...typing, i]);
                    }}
                  >
                    Type it
                  </button>
                </>
              ) : (
                <span className={css.value}>
                  <TextInput
                    label={`Value for “${words}”`}
                    value={condition.value}
                    placeholder={placeholder}
                    code={condition.look === "address" || condition.look.endsWith("-regex")}
                    onChange={(value) => {
                      // The parts must not replace the box halfway through a word.
                      if (!typing.includes(i)) setTyping([...typing, i]);
                      update(changeCondition(draft, i, { value }));
                    }}
                  />
                </span>
              )}
              {rule.conditions.length > 1 && (
                <button
                  type="button"
                  className={css.remove}
                  aria-label="Remove this condition"
                  title="Remove this condition"
                  onClick={() => {
                    const after = Math.min(i, rule.conditions.length - 2);
                    next.current = `[data-condition="${after}"] button`;
                    setTyping(typing.filter((n) => n !== i).map((n) => (n > i ? n - 1 : n)));
                    update(removeCondition(draft, i));
                  }}
                >
                  <X size={16} aria-hidden="true" />
                </button>
              )}
              <Problem condition={condition} />
            </div>
          );
        })}
        <div className={css.line}>
          <span className={css.word} />
          <button type="button" className={css.link} onClick={() => update(addCondition(draft))}>
            Add a condition
          </button>
        </div>

        <div className={css.then}>
          {actions.map((action, i) => (
            <div className={css.line} key={action} data-action={action}>
              <span className={i === 0 ? css.when : css.word}>{i === 0 ? "Then" : "and"}</span>
              <span>{ACTION_WORDS[action].choose}</span>
              {control(action)}
              <button
                type="button"
                className={css.remove}
                aria-label="Remove this action"
                title="Remove this action"
                onClick={() => {
                  if (action === "group") setNaming(false);
                  next.current = "[data-add] button";
                  update(removeAction(draft, action));
                }}
              >
                <X size={16} aria-hidden="true" />
              </button>
              {action === "group" && naming && reserved && (
                <small className={css.bad} role="status">
                  Layby uses that name for its own group.
                </small>
              )}
              {action === "pin" && (
                <small className={css.note}>
                  Pinned tabs come first, sit outside groups, and never close.
                </small>
              )}
            </div>
          ))}
          {more.length > 0 && (
            <div className={css.line} data-add>
              <span className={css.when}>{actions.length === 0 ? "Then" : ""}</span>
              <Select
                label="Add an action"
                placeholder="Add an action"
                quiet
                value={null}
                options={more.map((action) => ({
                  value: action,
                  text: capitalised(ACTION_WORDS[action].choose),
                }))}
                onChange={(action) => {
                  if (action === "pin" || action === "profile") {
                    next.current = `[data-action="${action}"] button`;
                  }
                  update(addAction(draft, action, firstProfile));
                }}
              />
            </div>
          )}
        </div>
      </div>

      <Matches draft={deferred} shared={shared} tabs={props.tabs} closed={props.closed} />

      <div ref={foot} className={css.foot}>
        <Button main onClick={done}>
          Done
        </Button>
        <Button
          icon={<ArrowUp size={16} aria-hidden="true" />}
          disabled={at <= 0}
          onClick={() => move(-1)}
        >
          Move up
        </Button>
        <Button
          icon={<ArrowDown size={16} aria-hidden="true" />}
          disabled={at < 0 || at === same.length - 1}
          onClick={() => move(1)}
        >
          Move down
        </Button>
        <span className={css.last}>
          <Button
            onClick={() => {
              finished.current = true;
              props.onDelete();
            }}
          >
            Delete
          </Button>
        </span>
      </div>
    </div>
  );
}
