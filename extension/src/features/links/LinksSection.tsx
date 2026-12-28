import { Copy, Plus } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ask } from "../../chrome/messages";
import type { HelperState } from "../../chrome/session";
import { Button } from "../../ui/Button";
import { Section } from "../../ui/Section";
import css from "./LinksSection.module.css";
import { linksStep } from "./links-step";

// The page can't know where that folder is, so the text names it instead of giving a path.
const COMMAND = "./layby-helper install";
const CHECK_EVERY = 3_000;

const connect = () => void ask({ do: "connect" });

export function LinksSection(props: {
  linksOn: boolean;
  /** The helper's last answer, and "connecting" only before the first one. */
  helper: HelperState;
  /** Resolves false when the setting wasn't saved. */
  onLinks: (on: boolean) => Promise<boolean>;
  /** Missing while this profile has no id, so no link rule can name it. */
  onNewRule?: () => void;
  /** The link rules. */
  children: ReactNode;
}) {
  const { linksOn, helper } = props;
  const [isPressed, setPressed] = useState(false);
  const [copied, setCopied] = useState("Copy");
  const section = useRef<HTMLDivElement>(null);
  const isActed = useRef(false);
  const isSent = useRef(false);
  const step = linksStep(linksOn, helper, isPressed);
  const isAsking = step === "helper";

  // Else turning links off later would turn them straight back on.
  if (linksOn && isPressed) setPressed(false);

  useEffect(() => {
    if (!isPressed || linksOn || helper !== "here" || isSent.current) return;
    isSent.current = true;
    void props.onLinks(true).then((isSaved) => {
      if (!isSaved) setPressed(false);
    });
  });

  useEffect(() => {
    if (!isAsking) return;
    const timer = setInterval(() => {
      if (!document.hidden) connect();
    }, CHECK_EVERY);
    return () => clearInterval(timer);
  }, [isAsking]);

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
    setPressed(true);
  }

  function turnOff() {
    setPressed(false);
    void props.onLinks(false);
  }

  function copy() {
    navigator.clipboard.writeText(COMMAND).then(
      () => setCopied("Copied"),
      () => setCopied("Couldn’t copy"),
    );
  }

  const isOn = step === "on" || step === "lost";

  return (
    <div ref={section} tabIndex={-1} data-links>
      <Section
        title="Links from other apps"
        action={
          isOn && (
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
              <Button onClick={() => press(() => setPressed(false))}>Cancel</Button>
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
        {isOn && props.children}
      </Section>
    </div>
  );
}
