import type { RuleGroup } from "@layby/shared";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vite-plus/test";
import { OrderChips } from "./OrderChips";
import { reorder } from "./reorder";

const order = ["reviews", "reading", "other", "dormant"];

test.each([
  ["to the right", "reviews", 2, ["reading", "other", "reviews", "dormant"]],
  ["to the left", "other", 1, ["reviews", "other", "reading", "dormant"]],
  ["to the first place", "dormant", 0, ["dormant", "reviews", "reading", "other"]],
  ["to the last place", "reviews", 3, ["reading", "other", "dormant", "reviews"]],
])("a chip moves %s", (_, id, to, next) => {
  expect(reorder(order, id, to)).toEqual(next);
  expect(order).toEqual(["reviews", "reading", "other", "dormant"]);
});

test.each([
  ["dropped on itself", "reading", 1],
  ["moved before the first place", "reviews", -1],
  ["moved past the last place", "dormant", 4],
  ["with an unknown id", "errands", 0],
])("a chip %s changes nothing", (_, id, to) => {
  expect(reorder(order, id, to)).toBe(order);
});

const reviews: RuleGroup = { id: "reviews", name: "Reviews", color: "orange" };

function labels(shownOrder: string[], groups: RuleGroup[]): string[] {
  const markup = renderToStaticMarkup(
    createElement(OrderChips, { order: shownOrder, groups, onOrder: () => {} }),
  );
  expect(markup).toContain("Pinned");
  return [...markup.matchAll(/aria-label="([^"]*, \d+ of \d+)"/g)].map((match) => match[1]!);
}

test.each([
  ["an empty order", [], [], []],
  ["no groups", ["other", "dormant"], [], ["Other tabs, 1 of 2", "Dormant, 2 of 2"]],
  [
    "a group",
    ["reviews", "other", "dormant"],
    [reviews],
    ["Reviews, 1 of 3", "Other tabs, 2 of 3", "Dormant, 3 of 3"],
  ],
  [
    "an id that names no group",
    ["gone", "reviews", "other"],
    [reviews],
    ["Reviews, 1 of 2", "Other tabs, 2 of 2"],
  ],
])("with %s, each chip says its place", (_, shownOrder, groups, said) => {
  expect(labels(shownOrder, groups)).toEqual(said);
});
