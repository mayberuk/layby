import { Copy, Plus } from "lucide-react";
import { type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { askPageAccess, hasPageAccess, onPageAccess } from "../../chrome/access";
import { ask } from "../../chrome/messages";
import type { HelperState } from "../../chrome/session";
import { Button } from "../../ui/Button";
import { Section } from "../../ui/Section";
import css from "./LinksSection.module.css";
import { type LinksSetup, linksStep } from "./links-step";

// The page can't know where that folder is, so the text names it instead of giving a path.
const COMMAND = "./layby-helper install";
const CHECK_EVERY = 3_000;

const connect = () => void ask({ do: "connect" });

/** Whether Layby may use websites, asked of Chrome each time. Undefined until it has said. */
function usePageAccess(): boolean | undefined {
  const [access, setAccess] = useState<boolean>();
  useEffect(() => {
    const read = () => void hasPageAccess().then(setAccess);
    read();
    return onPageAccess(read);
  }, []);
  return access;
}

export function LinksSection(props: {
  linksOn: boolean;
  /** The helper's last answer, and "connecting" only before the first one. */
  helper: HelperState;
  setup: LinksSetup;
  onSetup: (setup: LinksSetup) => void;
  /** Resolves false when the setting wasn't saved. */
  onLinks: (on: boolean) => Promise<boolean>;
  /** Missing while this profile has no id, so no link rule can name it. */
  onNewRule?: () => void;
  /** The link rules. */
  children: ReactNode;
}) {
  const { linksOn, helper, setup, onSetup } = props;
  const isTurningOn = setup === "turn-on";
  const [copied, setCopied] = useState("Copy");
  const [isCardAsked, setCardAsked] = useState(false);
  const access = usePageAccess();
  const section = useRef<HTMLDivElement>(null);
  const explanation = useRef<HTMLDivElement>(null);
  const explanationTitle = useId();
  const isActed = useRef(false);
  const isSent = useRef(false);
  const step = linksStep(linksOn, helper, setup, access);
  const isAsking = step === "helper";
  const isExplaining = step === "access" || (linksOn && isCardAsked && access === false);

  useEffect(() => {
    if ((isTurningOn || setup === "links") && linksOn) {
      isSent.current = false;
      onSetup(null);
    }
    if (setup === "helper" && helper === "here") onSetup(null);
  }, [helper, isTurningOn, linksOn, onSetup, setup]);

  if (isCardAsked && (!linksOn || access)) setCardAsked(false);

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
    press(() => setCardAsked(false));
    if (linksOn) return;
    // Access can arrive before this answer, and would send the setting a second time.
    isSent.current = true;
    void answer.then(turnLinksOn);
  }

  function cancel() {
    onSetup(null);
    setCardAsked(false);
  }

  function copy() {
    navigator.clipboard.writeText(COMMAND).then(
      () => setCopied("Copied"),
      () => setCopied("Couldn’t copy"),
    );
  }

  return (
    <div ref={section} tabIndex={-1} data-links>
      <Section
        title="Links from other apps"
        action={
          linksOn && (
            <div className={css.actions}>
              <button type="button" className={css.quiet} onClick={() => press(turnOff)}>
                Turn off
              </button>
              {props.onNewRule && (
                <span data-new-link>
                  <Button icon={<Plus size={16} aria-hidden="true" />} onClick={props.onNewRule}>
                    New link rule
                  </Button>
                </span>
              )}
            </div>
          )
        }
      >
        {step === "off" && (
          <div className={css.box}>
            <h3 className={css.boxTitle}>Open each link in the right profile</h3>
            <Button main onClick={() => press(turnOn)}>
              Turn on
            </Button>
          </div>
        )}
        {step === "helper" && (
          <div className={css.box}>
            <h3 className={css.boxTitle}>First, install the helper</h3>
            <span>In the Layby folder</span>
            <div className={css.row}>
              <code className={css.command}>{COMMAND}</code>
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
        {linksOn && props.children}
        {linksOn && access === false && !isExplaining && (
          <p className={css.noCard}>
            Questions show on Layby’s icon
            <button
              type="button"
              className={css.quiet}
              onClick={() => press(() => setCardAsked(true))}
            >
              Show a card on the page instead
            </button>
          </p>
        )}
      </Section>
    </div>
  );
}
