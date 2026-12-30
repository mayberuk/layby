import { createRoot } from "react-dom/client";
import { ask } from "../../chrome/messages";
import { LinkCard } from "../../features/questions/LinkCard";
import cardStyles from "../../features/questions/LinkCard.module.css?inline";
import { pressGuard } from "../../features/questions/press-guard";
import type { Card } from "../../tabs/messages";
import buttonStyles from "../../ui/Button.module.css?inline";
import tokens from "../../ui/tokens.css?inline";

// The page's rules can reach the host element, so everything it could pass on is reset there.
const HOST = [
  "all: initial",
  "position: fixed",
  "inset: 16px 16px auto auto",
  "display: block",
  "z-index: 2147483647",
]
  .map((rule) => `${rule} !important`)
  .join(";");

// Without user-select the page could read the closed root through window.find and a selection.
const FRAME = `.frame {
  max-width: calc(100vw - 32px);
  color: var(--ink);
  font: 400 14.5px/1.45 system-ui, sans-serif;
  text-align: left;
  user-select: none;
}`;

// Each injection runs the script afresh, so what removes the last card is kept on the page.
const world = globalThis as { laybyCard?: () => void };

/**
 * The host is one of the page's own elements, so the page can make the card see-through or move it
 * over a button of its own. Pointer presses count only while the card is plainly what was clicked.
 */
function guardPresses(shadow: ShadowRoot, host: Element, frame: Element): () => void {
  const guard = pressGuard();
  const sight = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const { isVisible } = entry as IntersectionObserverEntry & { isVisible?: boolean };
        guard.sees(isVisible === true, performance.now());
      }
    },
    // Chrome answers `isVisible` only with both, and 100 is the shortest delay it allows.
    { trackVisibility: true, delay: 100 } as IntersectionObserverInit,
  );
  sight.observe(frame);
  const changes = new MutationObserver(() => guard.touched(performance.now()));
  changes.observe(host, { attributes: true });
  shadow.addEventListener(
    "click",
    (event) => {
      // A click from the keyboard counts no presses, and can't be aimed by what the page draws.
      if ((event as MouseEvent).detail === 0 || guard.allows(performance.now())) return;
      event.preventDefault();
      event.stopPropagation();
    },
    true,
  );
  return () => {
    sight.disconnect();
    changes.disconnect();
  };
}

/** Draws the card at the page's top right, in place of any card already there. */
export function mountCard(card: Card, mode: ShadowRootMode = "closed"): ShadowRoot {
  world.laybyCard?.();

  const host = document.createElement("div");
  host.popover = "manual";
  host.style.cssText = HOST;
  const shadow = host.attachShadow({ mode });
  const style = document.createElement("style");
  // The page's own :root is out of reach from in here.
  style.textContent = [tokens.replaceAll(":root", ".frame"), FRAME, buttonStyles, cardStyles].join(
    "\n",
  );
  const frame = document.createElement("div");
  frame.className = "frame";
  shadow.append(style, frame);
  // Keys pressed in the card aren't for the page's shortcuts.
  for (const type of ["keydown", "keypress", "keyup"]) {
    shadow.addEventListener(type, (event) => event.stopPropagation());
  }
  // Outside a modal dialog the page is inert, so the card couldn't be pressed.
  (document.querySelector("dialog:modal") ?? document.documentElement).append(host);
  host.showPopover();
  const unguard = guardPresses(shadow, host, frame);

  const root = createRoot(frame);
  const remove = () => {
    unguard();
    root.unmount();
    host.remove();
  };
  world.laybyCard = remove;
  root.render(
    <LinkCard
      card={card}
      onAnswer={async (answer) => {
        const result = await ask({ do: "card", key: card.key, answer });
        if (result.ok || answer === "gone") {
          remove();
          return null;
        }
        return result.problem;
      }}
    />,
  );
  return shadow;
}
