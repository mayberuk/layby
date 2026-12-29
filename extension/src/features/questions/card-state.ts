import type { OtherProfile } from "@layby/shared/protocol";
import type { Card } from "../../tabs/messages";
import type { OpenTab } from "../../tabs/saved-tab";

/** How long the spec gives a card before it goes away. */
const COUNTDOWN_MS = 8_000;

type Hold = "pointer" | "focus" | "answer";

/** Calls `onEnd` after 8 seconds, not counting the time anything holds it. */
export function countdown(onEnd: () => void) {
  const holds = new Set<Hold>();
  let left = COUNTDOWN_MS;
  let since = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let isOver = false;
  const resume = () => {
    since = Date.now();
    timer = setTimeout(() => {
      isOver = true;
      onEnd();
    }, left);
  };
  const pause = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    left -= Date.now() - since;
  };
  resume();
  return {
    hold(by: Hold, on: boolean): void {
      if (isOver) return;
      if (on) holds.add(by);
      else holds.delete(by);
      if (holds.size > 0) pause();
      else if (timer === null) resume();
    },
    stop(): void {
      pause();
      isOver = true;
    },
  };
}

// "Not found" and sign-in pages are left out: the page may simply be gone, or want a password.
const NO_ACCESS =
  /^(?:you need access|you need permission|request access|access denied|permission denied|(?:403 )?forbidden|(?:401 )?unauthorized)[.!]?$/i;

/** Whether this profile was refused the page. */
export function cantOpen(page: { title: string; status: number | null }): boolean {
  return page.status === 401 || page.status === 403 || NO_ACCESS.test(page.title.trim());
}

/** The card's heading and the line under it. `here` is empty when this profile's name isn't known. */
export function cardText(card: Card): { title: string; line: string } {
  switch (card.kind) {
    case "wrong": {
      const why = card.stays
        ? card.here
          ? `${card.here} can’t open this page.`
          : "Can’t be opened here."
        : card.here
          ? `This opened in ${card.here}.`
          : "Opened here.";
      return { title: "Wrong profile?", line: `${why} Move it to:` };
    }
    case "moved":
      return {
        title: card.here ? `Moved to ${card.here}` : "Moved here",
        line: `Open this page ${card.here ? "there" : "here"} every time?`,
      };
    case "rule-saved":
      return {
        title: "Rule saved",
        line: `This page opens ${card.here ? `in ${card.here}` : "here"} from now on.`,
      };
    case "open-already":
      return {
        title: "This was already open",
        line: "You’re on that tab now, where you left it.",
      };
  }
}

/** The current tab's question as a card, or null when there is nothing to ask. */
export function popupCard(tab: OpenTab, profiles: OtherProfile[]): Card | null {
  const { key, question } = tab;
  if (!question) return null;
  // Nothing tells the extension this profile's own name.
  const here = "";
  switch (question.kind) {
    case "wrong": {
      const others = profiles.map(({ id, name }) => ({ id, name }));
      const to = others.find((other) => other.id === question.to) ?? others[0];
      if (!to) return null;
      const stays = cantOpen({ title: tab.title, status: null });
      return { key, kind: "wrong", here, others, to: to.id, stays };
    }
    case "moved":
    case "rule-saved":
      return { key, kind: question.kind, here };
    case "open-already":
      return { key, kind: "open-already" };
  }
}
