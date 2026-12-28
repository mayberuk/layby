import { useLayoutEffect, useRef, useState } from "react";
import type { ProfilesView } from "../../chrome/session";
import { Button } from "../../ui/Button";
import css from "./SharingLine.module.css";

const COMMAND = "vp install && vp run helper:install";
const names = new Intl.ListFormat("en-GB");

function labelFor({ helper, others }: ProfilesView): string {
  switch (helper) {
    case "connecting":
      return "";
    case "here":
      return others.length > 0
        ? `Shared with ${names.format(others.map(({ name }) => name))}`
        : "No other profile has Layby yet";
    case "not-installed":
    case "not-allowed":
      return "Rules not shared";
    case "stopped":
    case "old-helper":
    case "old-layby":
      return "Helper not answering";
  }
}

export function SharingLine(props: { profiles: ProfilesView; onRetry: () => void }) {
  const { profiles } = props;
  const [settled, setSettled] = useState<ProfilesView | null>(null);
  const line = useRef<HTMLDivElement>(null);
  const isRetried = useRef(false);

  // Connecting takes a moment, so the last answer stays up and its button keeps the focus.
  const isConnecting = profiles.helper === "connecting";
  if (!isConnecting && profiles !== settled) setSettled(profiles);
  const view = isConnecting ? settled : profiles;

  // A retry that works removes the pressed button, which would drop the focus to the page.
  useLayoutEffect(() => {
    if (!isRetried.current || view?.helper !== "here") return;
    isRetried.current = false;
    if (document.activeElement === document.body) line.current?.focus();
  });

  function retry() {
    isRetried.current = true;
    props.onRetry();
  }

  return (
    <div ref={line} className={css.line} tabIndex={-1} data-sharing>
      <span role="status" className={css.label}>
        {view && labelFor(view)}
      </span>
      {view && view.helper !== "here" && (
        <>
          <code className={css.command}>{COMMAND}</code>
          <Button onClick={retry}>Try again</Button>
        </>
      )}
    </div>
  );
}
