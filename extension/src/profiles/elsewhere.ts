import type { Result } from "@layby/shared/protocol";
import type { Feature } from "../tabs/feature";
import type { Keeper } from "../tabs/keeper";
import type { Answer } from "../tabs/messages";

async function search(keeper: Keeper, query: string): Promise<Answer> {
  return { ok: true, undo: null, found: (await keeper.profiles?.search(query)) ?? [] };
}

async function show(keeper: Keeper, to: string, tab: number): Promise<Answer> {
  const result: Result | "no-helper" = (await keeper.profiles?.show(to, tab)) ?? "no-helper";
  if (result === "done") return { ok: true, undo: null };
  // The words for "no-helper" are about moving a tab.
  return { ok: false, problem: result === "refused" ? "gone" : "no-answer" };
}

/** The popup's search of other profiles. */
export const elsewhereFeature: Feature = {
  name: "elsewhere",
  direct(keeper, message) {
    if (message.do === "search") return search(keeper, message.query);
    return message.do === "show" ? show(keeper, message.to, message.tab) : undefined;
  },
};
