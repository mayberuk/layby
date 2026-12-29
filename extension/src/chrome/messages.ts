import * as v from "valibot";
import type { Answer, Ask } from "../tabs/messages";

export type From = { page: number | null };

const FromPageSchema = v.strictObject({
  do: v.literal("card"),
  key: v.string(),
  answer: v.union([
    v.picklist(["always", "once", "edit-rule", "another-copy", "gone"]),
    v.strictObject({ move: v.string() }),
  ]),
});

const failed: Answer = { ok: false, problem: "failed" };

export async function ask(message: Ask): Promise<Answer> {
  try {
    const answer = await chrome.runtime.sendMessage<Ask, Answer | undefined>(message);
    return answer ?? failed;
  } catch {
    return failed;
  }
}

export function onAsk(handler: (message: Ask, from: From) => Promise<Answer>): void {
  chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
    void (async () => {
      try {
        if (sender.origin === chrome.runtime.getURL("").slice(0, -1)) {
          sendResponse(await handler(message as Ask, { page: null }));
          return;
        }
        const read = v.safeParse(FromPageSchema, message);
        const page = sender.tab?.id;
        sendResponse(
          read.success && page !== undefined ? await handler(read.output, { page }) : failed,
        );
      } catch {
        sendResponse(failed);
      }
    })();
    // Chrome 121 drops the answer to a listener that returns a promise instead.
    return true;
  });
}
