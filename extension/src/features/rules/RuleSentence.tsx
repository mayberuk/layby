import type { Rule, RuleGroup } from "@layby/shared";
import { ArrowRight, Pin } from "lucide-react";
import { Fragment } from "react";
import type { OtherName } from "../../tabs/messages";
import { Chip } from "../../ui/Chip";
import css from "./RuleList.module.css";
import { ACTION_WORDS, CONDITION_WORDS, GONE_PROFILE } from "./words";

/** The condition, the arrow and the result, as three siblings for the row's columns. */
export function RuleSentence(props: {
  rule: Rule;
  groups: RuleGroup[];
  /** This profile first, named "This profile". Missing: no link rules can be written. */
  profiles?: OtherName[];
}) {
  const { conditions, any, then, when } = props.rule;
  const group = props.groups.find(({ id }) => id === then.group);
  const named = group?.name.trim() ? group : undefined;
  const profile =
    props.profiles && when === "link" && then.profile !== undefined
      ? (props.profiles.find(({ id }) => id === then.profile)?.name ?? GONE_PROFILE)
      : undefined;
  const nothing =
    profile === undefined && !named && !then.pin && !then.place && then.close === undefined;
  return (
    <>
      <span className={css.if}>
        {conditions.map((condition, i) => {
          const { words } = CONDITION_WORDS[condition.look];
          // Words shared with the condition before aren't said twice.
          const said = conditions[i - 1]?.look !== condition.look;
          const start = i === 0 ? words.charAt(0).toUpperCase() + words.slice(1) : words;
          return (
            <Fragment key={i}>
              {i > 0 && (any ? " or " : " and ")}
              {said && `${start} `}
              <b>{condition.value.trim() || "…"}</b>
            </Fragment>
          );
        })}
      </span>
      <ArrowRight size={16} aria-hidden="true" />
      <span className={css.do}>
        {profile !== undefined && (
          <span className={css.profile}>
            {ACTION_WORDS.profile.says} {profile}
          </span>
        )}
        {named && <Chip color={named.color}>{named.name}</Chip>}
        {then.pin && (
          <span className={css.pinned}>
            <Pin size={16} aria-hidden="true" />
            {ACTION_WORDS.pin.says}
          </span>
        )}
        {then.place && (
          <span>
            {ACTION_WORDS.place.says} {then.place}
          </span>
        )}
        {then.close === null && <span>{ACTION_WORDS.keep.says}</span>}
        {typeof then.close === "number" && (
          <span>
            {ACTION_WORDS.close.says} {ACTION_WORDS.close.length(then.close)}
          </span>
        )}
        {nothing && <span className={css.nothing}>Nothing yet</span>}
      </span>
    </>
  );
}
