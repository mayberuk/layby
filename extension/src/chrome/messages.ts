import type { Answer, Ask } from "../tabs/messages";

const failed: Answer = { ok: false, problem: "failed" };

export async function ask(message: Ask): Promise<Answer> {
  try {
    const answer = await chrome.runtime.sendMessage<Ask, Answer | undefined>(message);
    return answer ?? failed;
  } catch {
    return failed;
  }
}

export function onAsk(handler: (message: Ask) => Promise<Answer>): void {
  chrome.runtime.onMessage.addListener((message: Ask, _sender, sendResponse) => {
    void (async () => {
      try {
        sendResponse(await handler(message));
      } catch {
        sendResponse(failed);
      }
    })();
    // Chrome 121 drops the answer to a listener that returns a promise instead.
    return true;
  });
}
