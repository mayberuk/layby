import type { Rule } from "@layby/shared";
import { type ReactNode, useState } from "react";
import { Button } from "../../ui/Button";
import { Section } from "../../ui/Section";
import type { Offer } from "./suggest-rules";
import css from "./WelcomeForm.module.css";

function words(offers: number, picked: number, isLinks: boolean): string {
  let start = "Start without rules";
  if (offers === 0) start = "Start";
  else if (picked > 0) start = `Add ${picked} rule${picked === 1 ? "" : "s"}`;
  if (isLinks) return `${start} and set up links`;
  return picked > 0 ? `${start} and start` : start;
}

export function WelcomeForm(props: {
  offers: Offer[];
  /** The rule as a row of the Rules page says it. */
  sentence: (rule: Rule) => ReactNode;
  isBusy: boolean;
  onBegin: (picked: Offer[], isLinks: boolean) => void;
}) {
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set());
  const [isLinks, setLinks] = useState(false);
  const picked = props.offers.filter(({ rule }) => !unticked.has(rule.id));

  function tick(id: string, isTicked: boolean) {
    const next = new Set(unticked);
    if (isTicked) next.delete(id);
    else next.add(id);
    setUnticked(next);
  }

  return (
    <>
      {props.offers.length > 0 && (
        <Section title="Pick a few rules to start with">
          <ul className={css.list}>
            {props.offers.map(({ rule, open }) => (
              <li key={rule.id}>
                <label className={css.row}>
                  <input
                    type="checkbox"
                    checked={!unticked.has(rule.id)}
                    onChange={(event) => tick(rule.id, event.target.checked)}
                  />
                  {props.sentence(rule)}
                  <small className={css.count}>{open} open</small>
                </label>
              </li>
            ))}
          </ul>
        </Section>
      )}
      <Section
        title="Links from other apps"
        note="Links from chat and email can open in the right profile. This needs a small helper app, and Layby in each profile."
      >
        <label className={css.links}>
          <input
            type="checkbox"
            checked={isLinks}
            onChange={(event) => setLinks(event.target.checked)}
          />
          Set this up next
        </label>
      </Section>
      <div className={css.go}>
        <Button main disabled={props.isBusy} onClick={() => props.onBegin(picked, isLinks)}>
          {words(props.offers.length, picked.length, isLinks)}
        </Button>
      </div>
    </>
  );
}
