import { now } from "../../chrome/clock";
import { isWebAddress } from "../../profiles/receive";
import { type Sent, sendTab } from "../../profiles/send-tab";
import type { Feature } from "../../tabs/feature";
import type { Keeper } from "../../tabs/keeper";
import type { Answer, Problem } from "../../tabs/messages";
import type { OpenTab } from "../../tabs/saved-tab";
import { undoFor } from "../../tabs/undo";

const PROBLEMS: Record<Exclude<Sent, "moved">, Problem> = {
  changed: "changed",
  gone: "gone",
  "last-tab": "last-tab",
  "no-helper": "no-helper",
  refused: "refused",
  "no-such-profile": "no-answer",
  "cannot-start": "no-answer",
  "no-answer": "no-answer",
};

const refuse = (problem: Problem): Answer => ({ ok: false, problem });

/** The id of the undo, or null when it couldn't be saved. By then the tab has gone. */
async function saveUndo(keeper: Keeper, before: OpenTab): Promise<string | null> {
  const undo = undoFor([before], now());
  try {
    await keeper.inTurn(() => keeper.store.write({ undo }));
    return undo.id;
  } catch (error) {
    console.error("Layby couldn't save how to undo a move.", error);
    return null;
  }
}

async function move(keeper: Keeper, key: string, to: string): Promise<Answer> {
  // The undo needs the place the tab is in now.
  const before = await keeper.inTurn(async () =>
    (await keeper.sync()).saved.find((tab) => tab.key === key),
  );
  if (!before) return refuse("gone");
  if (!isWebAddress(before.url)) return refuse("refused");
  const sent = await sendTab(keeper, key, to, undefined, "move");
  if (sent !== "moved") return refuse(PROBLEMS[sent]);
  // Not before sending, because the answer can take a minute and only the last undo is kept.
  return { ok: true, undo: await saveUndo(keeper, before) };
}

/** Sends the tab the person chose to another profile. */
export const moveFeature: Feature = {
  name: "move",
  direct(keeper, message) {
    return message.do === "move" ? move(keeper, message.key, message.to) : undefined;
  },
};
