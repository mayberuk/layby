import { Check, CircleAlert } from "lucide-react";
import { CommandBox } from "../../ui/CommandBox";
import { Ok, Row, Rows, Scope } from "../../ui/Rows";
import { Section } from "../../ui/Section";
import { type Health, shortVersion } from "./helper-health";

export const INSTALL =
  "curl -fsSL https://github.com/mayberuk/layby/releases/latest/download/install.sh | sh";
export const CHECK = "~/.layby/layby-helper check";

function fixFor(health: "missing" | "old" | "silent", have: string, needs: string) {
  switch (health) {
    case "missing":
      return {
        status: "Not installed",
        title: "Install it once to connect your profiles",
        text: "Search across profiles, shared rules, links and Move need it. Everything else works without it.",
        command: INSTALL,
        after: "Paste this in Terminal. Layby connects by itself when it’s done.",
      };
    case "old":
      return {
        status: "Needs an update",
        title: "Update it to search other profiles",
        text: `This Layby needs helper ${needs}, and you have ${have}. Rules, links and Move still work.`,
        command: INSTALL,
        after: "Paste this in Terminal. Every profile reconnects by itself, so Chrome stays open.",
      };
    case "silent":
      return {
        status: "Not answering",
        title: "Layby can’t reach the helper",
        text: "It keeps trying every minute. Links stay where they open, and rule changes wait in this profile.",
        command: CHECK,
        after: "Still stuck? Paste this in Terminal. It says what’s wrong and how to fix it.",
      };
  }
}

export function HelperSection(props: {
  health: Exclude<Health, "connecting">;
  helperVersion?: string;
  laybyVersion: string;
  onRetry: () => void;
}) {
  const { health } = props;
  const have = shortVersion(props.helperVersion);
  const needs = shortVersion(props.laybyVersion);

  if (health === "working")
    return (
      <Section
        title="Helper"
        action={<Ok icon={<Check size={16} aria-hidden="true" />}>Connected</Ok>}
      >
        <Rows>
          <Row
            title={`Helper ${have}`}
            note="A small program on this computer that connects your profiles. It never goes online."
          >
            {() => have === needs && <Scope>Matches this Layby</Scope>}
          </Row>
        </Rows>
      </Section>
    );

  const fix = fixFor(health, have, needs);
  return (
    <Section
      title="Helper"
      action={<Ok icon={<CircleAlert size={16} aria-hidden="true" />}>{fix.status}</Ok>}
    >
      <CommandBox
        data-helper={health}
        title={fix.title}
        text={fix.text}
        command={fix.command}
        after={fix.after}
        onRetry={props.onRetry}
      />
    </Section>
  );
}
