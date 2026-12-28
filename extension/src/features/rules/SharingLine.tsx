import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ProfilesView } from "../../chrome/session";
import { Button } from "../../ui/Button";
import css from "./SharingLine.module.css";

// The page can't know where that folder is, so the line names it instead of giving a path.
const COMMAND = "./layby-helper install";
// With no helper the answer comes back too fast for "Looking" to be seen or read out.
const LOOKING_FOR = 500;
const names = new Intl.ListFormat("en-GB");

type Retry = "none" | "looking" | "looked";

export function labelFor({ helper, others }: ProfilesView, retry: Retry): string {
  if (retry === "looking" && helper !== "here") return "Looking for the helper…";
  const isLooked = retry === "looked";
  switch (helper) {
    case "connecting":
      return "";
    case "here":
      return others.length > 0
        ? `Shared with ${names.format(others.map(({ name }) => name))}`
        : "No other profile has Layby yet";
    case "not-installed":
    case "not-allowed":
      return isLooked ? "Looked again, still no helper" : "Rules not shared";
    case "stopped":
    case "old-helper":
    case "old-layby":
      return isLooked ? "Looked again, still not answering" : "Helper not answering";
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

  const [retry, setRetry] = useState<Retry>("none");
  // A later drop is news of its own, not the answer to an old press.
  if (view?.helper === "here" && retry !== "none") setRetry("none");

  useEffect(() => {
    if (retry !== "looking") return;
    const timer = setTimeout(() => setRetry("looked"), LOOKING_FOR);
    return () => clearTimeout(timer);
  }, [retry]);

  // A retry that works removes the pressed button, which would drop the focus to the page.
  useLayoutEffect(() => {
    if (!isRetried.current || view?.helper !== "here") return;
    isRetried.current = false;
    if (document.activeElement === document.body) line.current?.focus();
  });

  function tryAgain() {
    setRetry("looking");
    isRetried.current = true;
    props.onRetry();
  }

  return (
    <div ref={line} className={css.line} tabIndex={-1} data-sharing>
      <span role="status" className={css.label}>
        {view && labelFor(view, retry === "looked" && isConnecting ? "looking" : retry)}
      </span>
      {view && view.helper !== "here" && (
        <>
          <span>In the Layby folder</span>
          <code className={css.command}>{COMMAND}</code>
          <Button onClick={tryAgain}>Try again</Button>
        </>
      )}
    </div>
  );
}
