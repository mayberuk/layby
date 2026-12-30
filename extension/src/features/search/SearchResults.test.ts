import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import type { ClosedTab } from "../../tabs/saved-tab";
import { type PretendChrome, pretendChrome } from "../../testing/pretend-chrome";
import { SearchResults } from "./SearchResults";

let pretend: PretendChrome;
// For the icons' addresses, which Chrome gives.
beforeEach(() => void (pretend = pretendChrome()));
afterEach(() => pretend.remove());

const elsewhere = {
  isAnswered: true,
  found: [
    {
      id: "home",
      name: "Home",
      tabs: [{ tab: 7, title: "Backoff, a card game", url: "https://games.example/backoff" }],
    },
  ],
};
const closed = [
  { key: "a", state: "closed", title: "Backoff notes", url: "https://acme.example/a", group: null },
] as ClosedTab[];

const render = (props: Partial<Parameters<typeof SearchResults>[0]>) =>
  renderToStaticMarkup(
    createElement(SearchResults, {
      query: "backoff",
      open: [],
      closed: [],
      onOpen: () => {},
      onShow: () => {},
      ...props,
    }),
  );

test("another profile's tab says where it is open, above closed tabs", () => {
  const shown = render({ elsewhere, closed });
  expect(shown).toContain("Open in Home");
  expect(shown).toContain('title="Backoff, a card game"');
  expect(shown.indexOf("card game")).toBeLessThan(shown.indexOf("Backoff notes"));
});

test("doesn't say nothing matches before the other profiles have answered", () => {
  expect(render({ elsewhere: { found: [], isAnswered: false } })).toBe("");
  expect(render({ elsewhere: { found: [], isAnswered: true } })).toContain("Nothing matches");
});
