import { LIMITS, readRules, type Edit, type Shared } from "@layby/shared";
import { ArrowRight } from "lucide-react";
import type { OpenTab } from "../../tabs/saved-tab";
import { Select } from "../../ui/Select";
import css from "./AnyOtherTab.module.css";
import { ACTION_WORDS } from "./words";

const options = (limits: readonly number[]) => [
  ...limits.map((ms) => ({ value: String(ms), text: ACTION_WORDS.close.length(ms) })),
  { value: "never", text: "never" },
];

const limit = (value: string) => (value === "never" ? null : Number(value));

/** The rule list's last row, so it is four cells that the list lays out. */
export function AnyOtherTab(props: {
  shared: Shared;
  tabs: OpenTab[];
  onEdit: (edit: Edit) => void;
}) {
  const { dormantAfter, closeAfter } = props.shared;
  const rules = readRules(props.shared);
  const count = props.tabs.filter((tab) => rules.settle(tab).matched.length === 0).length;
  const longer = LIMITS.filter((ms) => dormantAfter === null || ms > dormantAfter);

  return (
    <>
      <span>
        Any other tab<small>Dormant tabs wait in a collapsed group until you click one.</small>
      </span>
      <ArrowRight size={16} aria-hidden="true" />
      <span>
        <span className={css.limit}>
          dormant after
          <Select
            label="Dormant after"
            value={String(dormantAfter ?? "never")}
            options={options(LIMITS)}
            onChange={(value) =>
              props.onEdit({ type: "limits", dormantAfter: limit(value), closeAfter })
            }
          />
        </span>
        <span className={css.limit}>
          closes after
          <Select
            label="Closes after"
            value={String(closeAfter ?? "never")}
            options={options(longer)}
            onChange={(value) =>
              props.onEdit({ type: "limits", dormantAfter, closeAfter: limit(value) })
            }
          />
        </span>
      </span>
      <small>{count > 0 ? `${count} open` : ""}</small>
    </>
  );
}
