import { createRoot } from "react-dom/client";
import { ask } from "../../chrome/messages";
import { LinkCard } from "../../features/questions/LinkCard";
import cardStyles from "../../features/questions/LinkCard.module.css?inline";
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

  const root = createRoot(frame);
  const remove = () => {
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
