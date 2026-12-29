import type { Rules, Settings, Watch } from "@layby/shared";
import type { From } from "../chrome/messages";
import type { LiveTab } from "../chrome/tabs";
import type { Keeper } from "./keeper";
import type { Answer, Ask } from "./messages";
import type { OpenTab } from "./saved-tab";

export type Round = {
  keeper: Keeper;
  saved: OpenTab[];
  live: LiveTab[];
  settings: Settings;
  rules: Rules;
  watch: Watch;
  now: number;
  /** Chrome's ids of groups the person dragged since the last round. */
  draggedGroups: number[];
};

export type Feature = {
  name: string;
  /** Called at once on every start, before any `await`, so that no event is missed. */
  listen?(): void;
  /** Runs after every comparison, inside `inTurn`. True when it changed Chrome or a record. */
  round?(round: Round): Promise<boolean>;
  /** Outside inTurn so another profile can answer while this one keeps working. */
  direct?(keeper: Keeper, message: Ask, from: From): Promise<Answer> | undefined;
  /** Runs inside `inTurn`. Undefined when the message isn't its own. */
  answer?(keeper: Keeper, message: Ask): Promise<Answer> | undefined;
};
