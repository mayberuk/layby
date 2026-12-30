import { refuse } from "./covered";
import { createEvent } from "./events";
import type { Wire } from "./wire";

export const extensionId = "abcdefghijklmnopabcdefghijklmnop";
export const extensionOrigin = `chrome-extension://${extensionId}/`;
const iconStore = `${extensionOrigin}_favicon/`;

type Reply = (answer?: unknown) => void;
type Sender = { id: string; url: string; origin: string; tab?: { id: number } };

const asSent = (value: unknown): unknown => JSON.parse(JSON.stringify(value) ?? "null");

function hueOf(text: string): number {
  let sum = 0;
  for (const letter of text) sum = (sum * 31 + letter.charCodeAt(0)) % 360;
  return sum;
}

/** A review screen runs in an ordinary page, where Chrome's icon store can't be read. */
function pretendIcon(pageUrl: string): string {
  const fill = `hsl(${hueOf(pageUrl)} 60% 45%)`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${fill}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/**
 * Gives an icon's address as a picture whenever `href` is read, until the returned function is
 * called. `getURL` is too early, because callers add `pageUrl` to what it returns.
 */
export function drawIcons(): () => void {
  const real = Object.getOwnPropertyDescriptor(URL.prototype, "href");
  if (!real) throw new Error("URL has no href to replace.");
  Object.defineProperty(URL.prototype, "href", {
    ...real,
    get(this: URL) {
      const address = real.get?.call(this) as string;
      const pageUrl = address.startsWith(iconStore) && this.searchParams.get("pageUrl");
      return pageUrl ? pretendIcon(pageUrl) : address;
    },
  });
  return () => void Object.defineProperty(URL.prototype, "href", real);
}

export function createRuntime(wire: Wire) {
  const onMessage = createEvent<[unknown, Sender, Reply]>(wire);
  const onStartup = createEvent<[]>(wire);
  const onInstalled = createEvent<[{ reason: string }]>(wire);
  const unanswered = new Set<(error: Error) => void>();
  let version = "2.0.0";
  let reloads = 0;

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
    const url = `${extensionOrigin}popup.html`;
    return deliver(message, { id: extensionId, url, origin: extensionOrigin.slice(0, -1) });
  }

  function deliver(message: unknown, sender: Sender): Promise<unknown> {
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

  const api = {
    id: extensionId,
    lastError: undefined as { message: string } | undefined,
  };

  /** Chrome gives `lastError` only while the listeners of what failed are running. */
  function duringError(message: string, work: () => void): void {
    api.lastError = { message };
    try {
      work();
    } finally {
      api.lastError = undefined;
    }
  }

  return {
    onStartup,
    onInstalled,
    duringError,
    version: (to: string) => void (version = to),
    reloads: () => reloads,
    sendFrom: (tabId: number, url: string, message: unknown) =>
      deliver(message, { id: extensionId, url, origin: new URL(url).origin, tab: { id: tabId } }),
    api: Object.assign(api, {
      sendMessage,
      getManifest: () => ({ manifest_version: 3, name: "Layby", version }),
      // As in Chrome, the background code ends here.
      reload() {
        reloads++;
        wire.stop();
      },
      getURL(path: string) {
        const address = extensionOrigin + path.replace(/^\//, "");
        return address.startsWith(iconStore) ? new URL(address).href : address;
      },
      onMessage: onMessage.api,
      onStartup: onStartup.api,
      onInstalled: onInstalled.api,
    }),
  };
}
