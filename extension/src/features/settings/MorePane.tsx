import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { openShortcuts, shortcuts } from "../../chrome/about";
import { Button } from "../../ui/Button";
import { PaneHead } from "../../ui/Pane";
import { Ok, Row, Rows, Scope } from "../../ui/Rows";
import { Section } from "../../ui/Section";
import { shortVersion } from "./helper-health";
import css from "./Settings.module.css";

/** `KEPT_CLOSED` in the store. */
const KEPT = "10,000";

export function MorePane(props: {
  laybyVersion: string;
  /** Null when it can't be said. */
  alike: number | null;
  closedCount: number;
  onClear: () => void;
  onSave: () => void;
  onRestore: (file: File) => void;
  onFailed: (words: string) => void;
}) {
  const [keys, setKeys] = useState<{ open: string; snooze: string }>();
  const input = useRef<HTMLInputElement>(null);
  const { closedCount } = props;

  useEffect(() => {
    // Read again on the way back, because Chrome's page is where they change.
    const read = () => void shortcuts().then(setKeys, () => setKeys(undefined));
    read();
    window.addEventListener("focus", read);
    return () => window.removeEventListener("focus", read);
  }, []);

  const key = (value: string | undefined) =>
    value === undefined ? null : value ? <kbd className={css.key}>{value}</kbd> : "Not set";

  return (
    <>
      <PaneHead title="Shortcuts and data" />
      <Section
        title="Shortcuts"
        action={
          <Button
            onClick={() =>
              void openShortcuts().catch(() =>
                props.onFailed("Couldn’t open Chrome’s shortcuts page."),
              )
            }
          >
            Change in Chrome
          </Button>
        }
      >
        <Rows>
          <Row title="Open Layby and search">{() => key(keys?.open)}</Row>
          <Row title="Snooze this tab">{() => key(keys?.snooze)}</Row>
        </Rows>
      </Section>
      <Section title="Updates">
        <Rows>
          <Row
            title={`Layby ${shortVersion(props.laybyVersion)}`}
            note="After you replace Layby’s files, every open profile reloads it by itself."
          >
            {() =>
              props.alike !== null && (
                <Ok icon={<Check size={16} aria-hidden="true" />}>
                  Same in {props.alike === 2 ? "both" : `all ${props.alike}`} profiles
                </Ok>
              )
            }
          </Row>
        </Rows>
      </Section>
      <Section title="Your data" action={<Scope>Stays on this computer</Scope>}>
        <Rows>
          <Row title="Closed tabs" note={`Layby keeps the latest ${KEPT}.`}>
            {() => (
              <>
                <Scope>{closedCount.toLocaleString("en-GB")} kept</Scope>
                <Button disabled={closedCount === 0} onClick={props.onClear}>
                  Clear all
                </Button>
              </>
            )}
          </Row>
          <Row
            title="Rules and settings"
            note="Save a copy, or bring one back on another computer."
          >
            {() => (
              <>
                <Button onClick={props.onSave}>Save to a file</Button>
                <span data-restore>
                  <Button onClick={() => input.current?.click()}>Restore</Button>
                </span>
                <input
                  ref={input}
                  type="file"
                  accept=".json,application/json"
                  aria-label="A saved settings file"
                  hidden
                  onChange={(event) => {
                    const [file] = event.target.files ?? [];
                    // Cleared, so that the same file can be picked again.
                    event.target.value = "";
                    if (file) props.onRestore(file);
                  }}
                />
              </>
            )}
          </Row>
        </Rows>
      </Section>
    </>
  );
}
