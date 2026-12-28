import { expect, test } from "vite-plus/test";
import { orderAfterDrag } from "./after-drag";

type Case = { name: string; order: string; dragged: string; bar: string; after: string };

const cases: Case[] = [
  {
    name: "a group dragged right goes after the one now on its left",
    order: "mail work trees other dormant",
    dragged: "mail",
    bar: "work trees mail other dormant",
    after: "work trees mail other dormant",
  },
  {
    name: "a group dragged left goes after the one now on its left",
    order: "mail work trees other dormant",
    dragged: "trees",
    bar: "mail trees work other dormant",
    after: "mail trees work other dormant",
  },
  {
    name: "a group with nothing on its left goes first",
    order: "mail work trees other dormant",
    dragged: "trees",
    bar: "trees mail work other",
    after: "trees mail work other dormant",
  },
  {
    name: "a block the order doesn't know is passed over",
    order: "mail work trees other dormant",
    dragged: "trees",
    bar: "mail trip trees work",
    after: "mail trees work other dormant",
  },
  {
    name: "a group with only unknown blocks on its left goes first",
    order: "mail work other dormant",
    dragged: "work",
    bar: "trip work mail",
    after: "work mail other dormant",
  },
  {
    name: "a tab without a group on its left puts it after the other tabs",
    order: "mail work other dormant",
    dragged: "mail",
    bar: "work other mail other dormant",
    after: "work other mail dormant",
  },
  {
    name: "Dormant can be dragged too",
    order: "mail work other dormant",
    dragged: "dormant",
    bar: "mail dormant work other",
    after: "mail dormant work other",
  },
  {
    name: "groups that aren't in this window stay beside their neighbours",
    order: "ash mail birch work cedar other dormant",
    dragged: "mail",
    bar: "work mail other",
    after: "ash birch work mail cedar other dormant",
  },
  {
    name: "a group the order doesn't know changes nothing",
    order: "mail work other dormant",
    dragged: "trip",
    bar: "mail trip work",
    after: "mail work other dormant",
  },
  {
    name: "a group that has left the window changes nothing",
    order: "mail work other dormant",
    dragged: "mail",
    bar: "work other dormant",
    after: "mail work other dormant",
  },
];

test.each(cases)("$name", ({ order, dragged, bar, after }) => {
  expect(orderAfterDrag(order.split(" "), dragged, bar.split(" "))).toEqual(after.split(" "));
});
