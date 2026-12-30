import { expect, test } from "vite-plus/test";
import { paneFor } from "./panes";

test.each([
  ["rule=abc", "rules"],
  ["tab=7", "rules"],
  ["added=2&undo=u1", "rules"],
  ["added=2&undo=u1&links=", "links"],
  ["links", "links"],
  ["helper", "profiles"],
  ["pane=closing", "closing"],
  ["pane=nonsense", null],
  ["", null],
])("the address words %s open %s", (words, pane) => {
  expect(paneFor(new URLSearchParams(words))).toBe(pane);
});
