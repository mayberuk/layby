import {
  createJoiner,
  type FromHelper,
  HELPER_NAME,
  MARK_KEY,
  readFromHelper,
  type ToHelper,
} from "@layby/shared/protocol";

export type HelperEnd = "not-installed" | "not-allowed" | "stopped";
export type Line = { send(message: ToHelper): void; close(): void };
export type LineEvents = { message(message: FromHelper): void; end(why: HelperEnd): void };

export async function saveMark(mark: string): Promise<void> {
  await chrome.storage.local.set({ [MARK_KEY]: mark });
}

/** Chrome gives no error codes, only these words. */
function endOf(message = ""): HelperEnd {
  if (message.includes("not found")) return "not-installed";
  return message.includes("forbidden") ? "not-allowed" : "stopped";
}

export function openLine(on: LineEvents): Line {
  let isOver = false;
  const end = (why: HelperEnd) => {
    if (isOver) return;
    isOver = true;
    on.end(why);
  };
  let port: chrome.runtime.Port;
  try {
    port = chrome.runtime.connectNative(HELPER_NAME);
  } catch {
    // Later, so the caller has the line before it hears of its end.
    queueMicrotask(() => end("not-installed"));
    return { send() {}, close: () => void (isOver = true) };
  }

  const join = createJoiner();
  port.onMessage.addListener((raw: unknown) => {
    const whole = join(raw);
    if (whole === null) return;
    const message = readFromHelper(whole);
    if (message) on.message(message);
    // Never the message itself, which can hold addresses, titles and rules.
    else console.warn("Layby couldn't read a message from its helper.");
  });
  port.onDisconnect.addListener(() => end(endOf(chrome.runtime.lastError?.message)));

  return {
    send(message) {
      try {
        port.postMessage(message);
      } catch {
        // Chrome throws once the port is gone, and `end` says so.
      }
    },
    close() {
      isOver = true;
      port.disconnect();
    },
  };
}
