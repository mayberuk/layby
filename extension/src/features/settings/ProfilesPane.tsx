import { useLayoutEffect, useRef } from "react";
import type { ProfilesView } from "../../chrome/session";
import { Lead, PaneHead } from "../../ui/Pane";
import { Row, Rows, Scope, THIS_PROFILE } from "../../ui/Rows";
import { Section } from "../../ui/Section";
import { Switch } from "../../ui/Switch";
import { healthOf } from "./helper-health";
import { HelperSection } from "./HelperSection";

export function ProfilesPane(props: {
  view: ProfilesView;
  findable: boolean;
  laybyVersion: string;
  onFindable: (on: boolean) => void;
  onRetry: () => void;
}) {
  const { view, findable } = props;
  const health = healthOf(view);
  const heading = useRef<HTMLHeadingElement>(null);
  const isRetried = useRef(false);
  // A state that changes takes its Try again button away, which would leave the focus on the page.
  useLayoutEffect(() => {
    if (!isRetried.current || document.activeElement !== document.body) return;
    isRetried.current = false;
    heading.current?.focus();
  });
  const helper = health !== "connecting" && (
    <HelperSection
      key={health}
      health={health}
      helperVersion={view.version}
      laybyVersion={props.laybyVersion}
      onRetry={() => {
        isRetried.current = true;
        props.onRetry();
      }}
    />
  );

  return (
    <>
      <PaneHead ref={heading} title="Profiles" />
      <Lead>
        Rules, closing times and snooze times are the same everywhere. Anything marked “
        {THIS_PROFILE}” is set in each profile.
      </Lead>
      {health !== "working" && helper}
      <Section title="Finding tabs" action={<Scope>{THIS_PROFILE}</Scope>}>
        <Rows>
          <Row
            title="Other profiles can find this profile’s open tabs"
            note={
              findable
                ? "Their titles show when you search in another profile. They aren’t saved there."
                : "Searching in another profile shows nothing from this one."
            }
          >
            {(id) => <Switch labelledBy={id} on={findable} onChange={props.onFindable} />}
          </Row>
        </Rows>
      </Section>
      {(health === "working" || health === "old") && (
        <Section
          title="Profiles with Layby"
          note="Search finds tabs in the ones that are open. Their names come from Chrome."
        >
          <Rows>
            <Row title={view.name ?? "This profile"}>
              {() => <Scope>{view.name === undefined ? "Open now" : "This profile"}</Scope>}
            </Row>
            {view.others.map(({ id, name, here }) => (
              <Row key={id} title={name}>
                {() => <Scope>{here ? "Open now" : "Closed"}</Scope>}
              </Row>
            ))}
          </Rows>
        </Section>
      )}
      {health === "working" && helper}
    </>
  );
}
