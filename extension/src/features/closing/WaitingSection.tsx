import type { OpenTab } from "../../tabs/saved-tab";
import type { useAction } from "../../tabs/useAction";

export function WaitingSection(_props: {
  tabs: OpenTab[];
  onOpen: (key: string) => void;
  run: ReturnType<typeof useAction>["run"];
}) {
  return null;
}
