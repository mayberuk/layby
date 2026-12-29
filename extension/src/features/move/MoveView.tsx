import type { OpenTab } from "../../tabs/saved-tab";
import type { useAction } from "../../tabs/useAction";

export function MoveView(_props: {
  tab: OpenTab;
  run: ReturnType<typeof useAction>["run"];
  onBack: () => void;
}) {
  return null;
}
