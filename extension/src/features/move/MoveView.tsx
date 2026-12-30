import { shownAddress } from "@layby/shared";
import { ArrowLeft, UserRound } from "lucide-react";
import { useRef, useState } from "react";
import { openRules } from "../../chrome/pages";
import type { HelperState } from "../../chrome/session";
import { useProfiles } from "../../profiles/useProfiles";
import type { OpenTab } from "../../tabs/saved-tab";
import type { useAction } from "../../tabs/useAction";
import { Button } from "../../ui/Button";
import css from "./MoveView.module.css";

function NoHelper({ helper }: { helper: Exclude<HelperState, "here" | "connecting"> }) {
  const isMissing = helper === "not-installed" || helper === "not-allowed";
  function onPress() {
    openRules("helper").catch((error: unknown) => {
      console.error("Layby couldn't open its Rules page.", error);
    });
  }
  return (
    <>
      <p className={css.line}>
        Moving a tab needs Layby’s helper, which {isMissing ? "isn’t installed" : "isn’t answering"}
        .
      </p>
      <Button wide onClick={onPress}>
        {isMissing ? "Set up the helper" : "See what to do"}
      </Button>
    </>
  );
}

export function MoveView(props: {
  tab: OpenTab;
  run: ReturnType<typeof useAction>["run"];
  onBack: () => void;
}) {
  const { tab } = props;
  const { helper, others } = useProfiles();
  const view = useRef<HTMLDivElement>(null);
  const shownTitle = tab.title || shownAddress(tab.url);
  const [asked, setAsked] = useState<{ to: string; title: string } | null>(null);
  // The record says so too, for a popup opened again before the answer.
  const to = asked?.to ?? tab.sending?.to ?? null;
  // Once the tab closes, `tab` is the next one in front, a moment before the answer comes.
  const title = asked?.title ?? shownTitle;

  async function move(profile: string, name: string) {
    if (to !== null) return;
    setAsked({ to: profile, title: shownTitle });
    const isMoved = await props.run(
      () => ({ do: "move", key: tab.key, to: profile }),
      `Moved to ${name}.`,
      undefined,
      true,
    );
    setAsked(null);
    // The person may have left this view while the other profile answered.
    if (!isMoved || !view.current) return;
    if (view.current.contains(document.activeElement)) {
      const popup = view.current.closest("[data-popup]");
      const undo = popup?.querySelector<HTMLElement>('[role="status"] button');
      (undo ?? popup?.querySelector("input"))?.focus();
    }
    props.onBack();
  }

  return (
    <div ref={view} className={css.view}>
      <div className={css.head}>
        <button
          type="button"
          className={css.back}
          aria-label="Back to tabs"
          title="Back to tabs"
          onClick={props.onBack}
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <h2 className={css.heading}>Move to another profile</h2>
      </div>
      <div className={css.scroll}>
        {helper === "connecting" ? (
          <p className={css.line}>Looking for the helper…</p>
        ) : helper !== "here" ? (
          <NoHelper helper={helper} />
        ) : others.length === 0 ? (
          <p className={css.line}>No other profile has Layby yet</p>
        ) : (
          <>
            <p className={css.what}>
              <span className={css.title} title={title}>
                {title}
              </span>
              <span>closes here and opens in the profile you pick.</span>
            </p>
            {others.map(({ id, name }) => (
              <button
                key={id}
                type="button"
                className={css.profile}
                title={name}
                data-row
                // Not `disabled`, which would drop the focus while the other profile answers.
                aria-disabled={to !== null}
                onClick={() => void move(id, name)}
              >
                <UserRound size={16} aria-hidden="true" />
                <span className={css.name}>{name}</span>
                <span className={css.sending} aria-live="polite">
                  {id === to && "Sending…"}
                </span>
              </button>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
