import { LIMITS, sayTime, type Shared } from "@layby/shared";
import { Check } from "lucide-react";
import { useLayoutEffect, useRef } from "react";
import { askPageAccess } from "../../chrome/access";
import { Button } from "../../ui/Button";
import { Lead, PaneHead } from "../../ui/Pane";
import { EVERY_PROFILE, LinkButton, Ok, Row, Rows, Scope, THIS_PROFILE } from "../../ui/Rows";
import { Section } from "../../ui/Section";
import { Select } from "../../ui/Select";
import { Switch } from "../../ui/Switch";
import css from "./ClosingPane.module.css";
import { ACTION_WORDS } from "./words";

const options = (limits: readonly number[]) => [
  ...limits.map((ms) => ({ value: String(ms), text: ACTION_WORDS.close.length(ms) })),
  { value: "never", text: "never" },
];
const limit = (value: string) => (value === "never" ? null : Number(value));

export function ClosingPane(props: {
  shared: Shared;
  /** Null once the first week is over. `count` is of the tabs it would have closed. */
  waiting: { starts: number; count: number } | null;
  now: number;
  /** Undefined until Chrome has said. */
  access: boolean | undefined;
  isExplaining: boolean;
  onExplaining: (isExplaining: boolean) => void;
  onAllowed: () => void;
  onStart: () => void;
  onSwitch: (
    change: { closesUnused: boolean } | { closesDuplicates: boolean },
    said: string,
  ) => void;
  onLimits: (
    change: { dormantAfter: number | null } | { closeAfter: number | null },
    said: string,
  ) => void;
  onRules: () => void;
}) {
  const { shared, waiting, access } = props;
  const closes = shared.closesUnused !== false;
  const duplicates = shared.closesDuplicates !== false;
  const { dormantAfter, closeAfter } = shared;
  const own = shared.rules.filter(
    (rule) => rule.when !== "link" && rule.then.close !== undefined,
  ).length;
  // A week from now is the same weekday, which needs no "next" here.
  const starts =
    waiting && sayTime(new Date(waiting.starts), new Date(props.now)).replace(/^next /, "");
  const explanation = useRef<HTMLDivElement>(null);
  const isExplaining = props.isExplaining && access === false;

  // Not on the button to Chrome, where a repeated Enter would skip the explanation.
  useLayoutEffect(() => {
    if (isExplaining) explanation.current?.focus();
  }, [isExplaining]);

  function continueToChrome() {
    // Nothing may come before this, because Chrome asks only while it counts this as the click.
    void askPageAccess().then(
      (isAllowed) => {
        props.onExplaining(false);
        if (isAllowed) props.onAllowed();
      },
      () => props.onExplaining(false),
    );
  }

  return (
    <div data-closing>
      <PaneHead title="Closing" />
      <Lead>A tab Layby closes goes to Closed tabs, where you can find and reopen it.</Lead>
      {closes && waiting && (
        <div className={css.box}>
          <div>
            <p>
              <strong>Nothing closes until {starts}.</strong>
            </p>
            <small>
              In your first week, Layby only lists what it would have closed. {waiting.count} so
              far.
            </small>
          </div>
          <Button onClick={props.onStart}>Start closing now</Button>
        </div>
      )}
      <Section title="Unused tabs" action={<Scope>{EVERY_PROFILE}</Scope>}>
        <Rows>
          <Row
            title="Close tabs I’ve stopped using"
            note="Pinned, kept and playing tabs never close."
          >
            {(id) => (
              <Switch
                labelledBy={id}
                on={closes}
                onChange={(on) =>
                  props.onSwitch(
                    { closesUnused: on },
                    on ? "Unused tabs close again." : "Unused tabs stay open.",
                  )
                }
              />
            )}
          </Row>
          {closes && (
            <>
              <Row
                sub
                title="Go dormant after"
                note="Dormant tabs wait in one collapsed group until you click them."
              >
                {() => (
                  <Select
                    label="Go dormant after"
                    value={String(dormantAfter ?? "never")}
                    options={options(LIMITS)}
                    onChange={(value) =>
                      props.onLimits({ dormantAfter: limit(value) }, "Dormant time saved.")
                    }
                  />
                )}
              </Row>
              <Row
                sub
                title="Close after"
                note={
                  <>
                    For tabs whose rule sets no time. {own} {own === 1 ? "rule sets" : "rules set"}{" "}
                    their own. <LinkButton onClick={props.onRules}>See rules</LinkButton>
                  </>
                }
              >
                {() => (
                  <Select
                    label="Close after"
                    value={String(closeAfter ?? "never")}
                    options={options(
                      LIMITS.filter((ms) => dormantAfter === null || ms > dormantAfter),
                    )}
                    onChange={(value) =>
                      props.onLimits({ closeAfter: limit(value) }, "Closing time saved.")
                    }
                  />
                )}
              </Row>
            </>
          )}
          <Row
            title="Close duplicates"
            note="When a page is open twice, the copy you used less closes after an hour unused."
          >
            {(id) => (
              <Switch
                labelledBy={id}
                on={duplicates}
                onChange={(on) =>
                  props.onSwitch(
                    { closesDuplicates: on },
                    on ? "Duplicates close." : "Duplicates stay open.",
                  )
                }
              />
            )}
          </Row>
        </Rows>
      </Section>
      <Section title="Typed text" action={<Scope>{THIS_PROFILE}</Scope>}>
        <Rows>
          <Row
            title="Look for typed text before closing a tab"
            note={
              access === false
                ? "Off, so every overdue tab waits for your answer instead of closing."
                : "A tab with typed text waits for your answer. Layby doesn’t save or send the text."
            }
          >
            {() =>
              access ? (
                <Ok icon={<Check size={16} aria-hidden="true" />}>Allowed</Ok>
              ) : (
                access === false && (
                  <Button main onClick={() => props.onExplaining(true)}>
                    Allow
                  </Button>
                )
              )
            }
          </Row>
        </Rows>
        {isExplaining && (
          <div
            ref={explanation}
            className={`${css.box} ${css.explain}`}
            role="group"
            aria-label="Website access"
            tabIndex={-1}
          >
            <div>
              <p>
                <strong>Chrome will ask about all your websites</strong>
              </p>
              <ul>
                <li>Chrome will say: “Read and change all your data on all websites”</li>
                <li>Layby uses it to look for typed text, and to show its link card</li>
                <li>Nothing leaves your computer</li>
              </ul>
            </div>
            <div className={css.buttons}>
              <Button onClick={continueToChrome}>Continue to Chrome’s question</Button>
              <Button onClick={() => props.onExplaining(false)}>Cancel</Button>
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}
