import type { Shared } from "@layby/shared";
import { ArrowRight } from "lucide-react";
import { LinkButton } from "../../ui/Rows";
import css from "./AnyOtherTab.module.css";
import { ACTION_WORDS } from "./words";

const says = (ms: number | null) => (ms === null ? "never" : ACTION_WORDS.close.length(ms));

/** The rule list's last row, so it is four cells that the list lays out. */
export function AnyOtherTab(props: { shared: Shared; onChange: () => void }) {
  const { dormantAfter, closeAfter, closesUnused } = props.shared;

  return (
    <>
      <span>Any other tab</span>
      <ArrowRight size={16} aria-hidden="true" />
      <span>
        {closesUnused === false ? (
          <span>stays open</span>
        ) : (
          <>
            <span className={css.limit}>dormant after {says(dormantAfter)}</span>
            <span className={css.limit}>closes after {says(closeAfter)}</span>
          </>
        )}
      </span>
      <LinkButton onClick={props.onChange}>Change</LinkButton>
    </>
  );
}
