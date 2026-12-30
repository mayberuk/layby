import { Copy } from "lucide-react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { askPageAccess } from "../../chrome/access";
import { ask } from "../../chrome/messages";
import type { HelperState } from "../../chrome/session";
import { Button } from "../../ui/Button";
import { Row, Rows, Scope, THIS_PROFILE } from "../../ui/Rows";
import { Section } from "../../ui/Section";
import { Switch } from "../../ui/Switch";
import { usePageAccess } from "../../ui/usePageAccess";
import css from "./LinksSection.module.css";
import { type LinksSetup, linksStep } from "./links-step";

const CHECK_EVERY = 3_000;

const connect = () => void ask({ do: "connect" });

export function LinksSection(props: {
  linksOn: boolean;
  /** The helper's last answer, and "connecting" only before the first one. */
  helper: HelperState;
  /** The command that installs the helper. */
  install: string;
  setup: LinksSetup;
  onSetup: (setup: LinksSetup) => void;
  /** Resolves false when the setting wasn't saved. */
  onLinks: (on: boolean) => Promise<boolean>;
  /** More rows, shown while links are on. */
  children: ReactNode;
}) {
  const { linksOn, helper, setup, onSetup } = props;
  const isTurningOn = setup === "turn-on";
  const [copied, setCopied] = useState("Copy");
  const access = usePageAccess();
  const section = useRef<HTMLDivElement>(null);
  const explanation = useRef<HTMLDivElement>(null);
  const explanationTitle = useId();
  const isActed = useRef(false);
  const isSent = useRef(false);
  const step = linksStep(linksOn, helper, setup, access);
  const isAsking = step === "helper";
  const isExplaining = step === "access";

  useEffect(() => {
    if ((isTurningOn || setup === "links") && linksOn) {
      isSent.current = false;
      onSetup(null);
    }
    if (setup === "helper" && helper === "here") onSetup(null);
  }, [helper, isTurningOn, linksOn, onSetup, setup]);

  function turnLinksOn() {
    isSent.current = true;
    void props.onLinks(true).then((isSaved) => {
      if (!isSaved) {
        isSent.current = false;
        onSetup(null);
      }
    });
  }

  // With access given already there's nothing to explain.
  useEffect(() => {
    if (!isTurningOn || linksOn || helper !== "here" || !access || isSent.current) return;
    turnLinksOn();
  });

  useEffect(() => {
    if (!isAsking) return;
    const timer = setInterval(() => {
      if (!document.hidden) connect();
    }, CHECK_EVERY);
    return () => clearInterval(timer);
  }, [isAsking]);

  useLayoutEffect(() => {
    const active = document.activeElement;
    // Not on the button to Chrome, where a repeated Enter would skip the explanation.
    if (!isExplaining || (active !== document.body && !section.current?.contains(active))) return;
    isActed.current = false;
    explanation.current?.focus();
  }, [isExplaining]);

  // A pressed button that goes away would drop the focus to the page.
  useLayoutEffect(() => {
    if (!isActed.current || document.activeElement !== document.body) return;
    isActed.current = false;
    section.current?.focus({ preventScroll: true });
  });

  function press(act: () => void) {
    isActed.current = true;
    act();
  }

  function turnOn() {
    isSent.current = false;
    setCopied("Copy");
    onSetup("turn-on");
  }

  function turnOff() {
    onSetup(null);
    void props.onLinks(false);
  }

  function continueToChrome() {
    // First, because Chrome asks only while it still counts this as the click.
    const answer = askPageAccess().catch(() => false);
    isActed.current = true;
    // Access can arrive before this answer, and would send the setting a second time.
    isSent.current = true;
    void answer.then(turnLinksOn);
  }

  function cancel() {
    onSetup(null);
  }

  function copy() {
    navigator.clipboard.writeText(props.install).then(
      () => setCopied("Copied"),
      () => setCopied("Couldn’t copy"),
    );
  }

  return (
    <div ref={section} className={css.section} tabIndex={-1} data-links>
      <Section title="Links from other apps" action={<Scope>{THIS_PROFILE}</Scope>}>
        <Rows>
          <Row
            title="Open each link in the right profile"
            note={
              linksOn
                ? undefined
                : "Links open in the profile you used last. Your link rules are kept."
            }
          >
            {(id) => (
              <Switch
                labelledBy={id}
                on={linksOn}
                onChange={() => press(linksOn ? turnOff : turnOn)}
              />
            )}
          </Row>
          {linksOn && props.children}
        </Rows>
        {step === "helper" && (
          <div className={css.box}>
            <h3 className={css.boxTitle}>First, install the helper</h3>
            <span>Paste this in Terminal.</span>
            <div className={css.row}>
              <code className={css.command}>{props.install}</code>
              <Button icon={<Copy size={16} aria-hidden="true" />} onClick={copy}>
                <span aria-live="polite">{copied}</span>
              </Button>
            </div>
            <div className={css.row}>
              <Button main onClick={connect}>
                Check now
              </Button>
              <Button onClick={() => press(cancel)}>Cancel</Button>
            </div>
          </div>
        )}
        {step === "lost" && (
          <div className={css.lost}>
            <p role="status" className={css.why}>
              <strong>The helper isn’t answering.</strong> Links open in the profile you used last
              until it’s back. Your rules are kept.
            </p>
            <Button onClick={() => press(connect)}>Try again</Button>
          </div>
        )}
        {isExplaining && (
          <div
            ref={explanation}
            className={css.box}
            role="group"
            aria-labelledby={explanationTitle}
            tabIndex={-1}
          >
            <h3 id={explanationTitle} className={css.boxTitle}>
              Chrome will ask about all your websites
            </h3>
            <span>Chrome will say: “Read and change all your data on all websites”</span>
            <ul className={css.facts}>
              <li>For a small card on a link you just opened from another app</li>
              <li>Also checks for typed text before closing a tab, without saving it</li>
              <li>Nothing leaves your computer</li>
              <li>Without it, unused tabs don’t close by themselves</li>
              <li>Without it, questions about links show on Layby’s icon</li>
            </ul>
            <div className={css.row}>
              <Button main onClick={continueToChrome}>
                Continue to Chrome’s question
              </Button>
              {!linksOn && (
                <Button onClick={() => press(turnLinksOn)}>Turn on without the card</Button>
              )}
              <Button onClick={() => press(cancel)}>Cancel</Button>
            </div>
          </div>
        )}
      </Section>
    </div>
  );
}
