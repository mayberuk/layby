import { refuse } from "./covered";
import { createEvent } from "./events";
import type { Wire } from "./wire";

function rgba(color: string): number[] {
  const parts = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!parts) refuse(`the badge colour ${color}`);
  return [...parts.slice(1).map((part) => Number.parseInt(part, 16)), 255];
}

/** The toolbar button and the keyboard shortcuts. */
export function createAction(wire: Wire, checkTab: (tabId: number) => void) {
  const marks = new Map<number, string>();
  const badge = { text: "", background: [0, 0, 0, 0], color: [0, 0, 0, 0] };
  const onCommand = createEvent<[string]>(wire);

  return {
    command: (name: string) => onCommand.emit(name),
    badge: (tabId?: number) => marks.get(tabId ?? -1) ?? badge.text,
    commandsApi: { onCommand: onCommand.api },
    actionApi: {
      setBadgeText: ({ text, tabId }: { text?: string; tabId?: number }) =>
        wire.request("action.setBadgeText", () => {
          if (tabId === undefined) badge.text = text ?? "";
          else {
            checkTab(tabId);
            if (text === undefined) marks.delete(tabId);
            else marks.set(tabId, text);
          }
        }),
      getBadgeText: ({ tabId }: { tabId?: number }) =>
        wire.request("action.getBadgeText", () => {
          if (tabId === undefined) return badge.text;
          checkTab(tabId);
          return marks.get(tabId) ?? badge.text;
        }),
      setBadgeBackgroundColor: ({ color }: { color: string }) =>
        wire.request("action.setBadgeBackgroundColor", () => {
          badge.background = rgba(color);
        }),
      getBadgeBackgroundColor: () =>
        wire.request("action.getBadgeBackgroundColor", () => [...badge.background]),
      setBadgeTextColor: ({ color }: { color: string }) =>
        wire.request("action.setBadgeTextColor", () => void (badge.color = rgba(color))),
      getBadgeTextColor: () => wire.request("action.getBadgeTextColor", () => [...badge.color]),
      openPopup: () => wire.request("action.openPopup", () => {}),
    },
  };
}
