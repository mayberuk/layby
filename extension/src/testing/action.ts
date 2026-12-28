import { refuse } from "./covered";
import { createEvent } from "./events";
import type { Wire } from "./wire";

function rgba(color: string): number[] {
  const parts = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  if (!parts) refuse(`the badge colour ${color}`);
  return [...parts.slice(1).map((part) => Number.parseInt(part, 16)), 255];
}

/** The toolbar button and the keyboard shortcuts. */
export function createAction(wire: Wire) {
  const badge = { text: "", background: [0, 0, 0, 0], color: [0, 0, 0, 0] };
  const onCommand = createEvent<[string]>(wire);

  return {
    command: (name: string) => onCommand.emit(name),
    commandsApi: { onCommand: onCommand.api },
    actionApi: {
      setBadgeText: ({ text }: { text: string }) =>
        wire.request("action.setBadgeText", () => void (badge.text = text)),
      getBadgeText: () => wire.request("action.getBadgeText", () => badge.text),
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
