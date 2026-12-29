import type { HelperState } from "../../chrome/session";

export type LinksStep = "off" | "helper" | "access" | "on" | "lost";
export type LinksSetup = "links" | "turn-on" | "helper" | null;

export function linksSetupFrom(asked: URLSearchParams): LinksSetup {
  if (asked.has("helper")) return "helper";
  return asked.has("links") ? "links" : null;
}

/**
 * `helper` is its last answer, so it is "connecting" only before the first one. `access` to
 * websites is undefined until Chrome has said.
 */
export function linksStep(
  linksOn: boolean,
  helper: HelperState,
  setup: LinksSetup,
  access: boolean | undefined,
): LinksStep {
  const isMissing = helper !== "here" && helper !== "connecting";
  if (setup === "helper" && isMissing) return "helper";
  if (linksOn) return isMissing ? "lost" : "on";
  if (setup !== "links" && setup !== "turn-on") return "off";
  if (isMissing) return "helper";
  return helper === "here" && access === false ? "access" : "off";
}

/**
 * The page drops an action asked for while a save waits. `after` holds one back instead, for what
 * nobody will press again. Every save has to be `add`ed for it to be waited for.
 */
export function saveQueue() {
  let last: Promise<unknown> = Promise.resolve();
  function add<T>(saving: Promise<T>): Promise<T> {
    last = Promise.allSettled([last, saving]);
    return saving;
  }
  async function after<T>(save: () => Promise<T>): Promise<T> {
    let seen;
    do {
      seen = last;
      await seen;
    } while (seen !== last);
    return add(save());
  }
  return { add, after };
}
