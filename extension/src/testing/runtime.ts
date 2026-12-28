import { refuse } from "./covered";
import { createEvent } from "./events";
import type { Wire } from "./wire";

export const extensionId = "abcdefghijklmnopabcdefghijklmnop";
export const extensionOrigin = `chrome-extension://${extensionId}/`;

type Reply = (answer?: unknown) => void;
type Sender = { id: string; url: string };

const asSent = (value: unknown): unknown => JSON.parse(JSON.stringify(value) ?? "null");

function hueOf(text: string): number {
  let sum = 0;
  for (const letter of text) sum = (sum * 31 + letter.charCodeAt(0)) % 360;
  return sum;
}

/** A review screen runs in an ordinary page, where Chrome's icon store can't be read. */
function pretendIcon(path: string): string {
  const address = new URL(path, extensionOrigin).searchParams.get("pageUrl") ?? path;
  const fill = `hsl(${hueOf(address)} 60% 45%)`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${fill}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function createRuntime(wire: Wire) {
  const onMessage = createEvent<[unknown, Sender, Reply]>(wire);
  const onStartup = createEvent<[]>(wire);
  const onInstalled = createEvent<[{ reason: string }]>(wire);
  const unanswered = new Set<(error: Error) => void>();

  // Pages send the messages, so a stop fails those in progress, as Chrome does.
  wire.onStop(() => {
    for (const fail of unanswered) {
      fail(
        new Error(
          "A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received",
        ),
      );
    }
  });

  // Real Chrome never delivers a message to the page that sent it. This does, because tests and
  // review screens run the page and the background code in one page.
  function sendMessage(message: unknown, ...others: unknown[]): Promise<unknown> {
    if (others.length > 0) refuse("chrome.runtime.sendMessage with more than a message");
    return new Promise((resolve, reject) => {
      let answered = false;
      const settle = (deliver: () => void) => {
        if (answered) return;
        answered = true;
        unanswered.delete(fail);
        wire.post(deliver);
      };
      const fail = (error: Error) => settle(() => reject(error));
      const reply: Reply = (answer) => settle(() => resolve(asSent(answer)));

      wire.post(() => {
        const listeners = [...onMessage.listeners];
        if (listeners.length === 0) {
          fail(new Error("Could not establish connection. Receiving end does not exist."));
          return;
        }
        unanswered.add(fail);
        let answersLater = false;
        for (const listener of listeners) {
          try {
            const sender = { id: extensionId, url: `${extensionOrigin}popup.html` };
            const result = listener(asSent(message), sender, reply);
            if (result instanceof Promise) {
              throw new Error("Chrome 121 ignores a promise from onMessage. Use sendResponse.");
            }
            answersLater ||= result === true;
          } catch (error) {
            fail(error as Error);
          }
        }
        if (!answersLater) settle(() => resolve(undefined));
      });
    });
  }

  return {
    onStartup,
    onInstalled,
    api: {
      id: extensionId,
      lastError: undefined,
      sendMessage,
      getURL: (path: string) =>
        /^\/?_favicon\//.test(path) ? pretendIcon(path) : extensionOrigin + path.replace(/^\//, ""),
      onMessage: onMessage.api,
      onStartup: onStartup.api,
      onInstalled: onInstalled.api,
    },
  };
}
