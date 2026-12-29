import { applyEdit, type Edit, type Rule, same } from "@layby/shared";
import { now } from "../../chrome/clock";
import { onInstalled, openWelcome } from "../../chrome/pages";
import { loadSettings } from "../../chrome/settings";
import type { Feature } from "../../tabs/feature";
import type { Keeper } from "../../tabs/keeper";
import type { Answer, Ask } from "../../tabs/messages";
import { saveShared } from "../../tabs/shared";
import { undoFor } from "../../tabs/undo";

type Picked = Extract<Ask, { do: "begin" }>["rules"];

const looks = ({ conditions }: Rule) =>
  conditions.map(({ look, value }) => ({ look, value: value.trim().toLowerCase() }));

/** Whether two rules are about the same tabs. */
const isAlike = (a: Rule, b: Rule) => a.when === b.when && same(looks(a), looks(b));

async function begin(keeper: Keeper, picked: Picked): Promise<Answer> {
  const at = now();
  const { shared } = await loadSettings(at);
  const edits: Edit[] = picked
    .filter(({ rule }) => !shared.rules.some((theirs) => isAlike(theirs, rule)))
    // A new rule goes to the top, so the last one saved is the first in the list.
    .toReversed()
    .map(({ rule, group }) => ({ type: "save-rule", rule, group }));
  const next = applyEdit(shared, { type: "batch", edits }, at);
  if (next === shared) return { ok: true, undo: null };
  const saved = { ...undoFor([], at), shared };
  await saveShared(keeper, next, saved, at);
  return { ok: true, undo: saved.id };
}

export const welcomeFeature: Feature = {
  name: "welcome",
  listen() {
    onInstalled(() => {
      openWelcome().catch((error: unknown) => {
        console.error("Layby couldn't open its welcome page.", error);
      });
    });
  },
  answer: (keeper, message) => (message.do === "begin" ? begin(keeper, message.rules) : undefined),
};
