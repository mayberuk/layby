import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test } from "vite-plus/test";
import { chosenTime, firstChoice, pressed, typed } from "./choice";
import { SnoozeView } from "./SnoozeView";

const tuesday = new Date(2026, 11, 29, 14, 10);
const friday2pm = new Date(2027, 0, 1, 14);
const saturday6pm = new Date(2027, 0, 2, 18);

test("it starts on tomorrow at 9 am", () => {
  expect(chosenTime(firstChoice(tuesday), tuesday)).toEqual(new Date(2026, 11, 30, 9));
});

test.each([
  ["a time that has a square", "fri 2pm", friday2pm],
  ["a time outside the grid's hours", "fri 5:10pm", new Date(2027, 0, 1, 17, 10)],
  ["a wait", "in 3 hours", new Date(2026, 11, 29, 17, 10)],
  ["a day past the grid", "in 10 days", new Date(2027, 0, 8, 14, 10)],
  ["something unreadable", "whenever", null],
  ["an emptied box", "", null],
])("typing %s chooses what it says", (_, text, time) => {
  expect(chosenTime(typed(text), tuesday)).toEqual(time);
});

describe("in turn", () => {
  test("pressing a square replaces the typed time", () => {
    expect(chosenTime(pressed(saturday6pm), tuesday)).toEqual(saturday6pm);
    expect(pressed(saturday6pm)).not.toHaveProperty("text");
  });

  test("typing replaces the pressed square, even with something unreadable", () => {
    expect(typed("fr")).not.toHaveProperty("square");
    expect(chosenTime(typed("fr"), tuesday)).toBeNull();
  });
});

test.each([
  ["already passed", new Date(2026, 11, 29, 9)],
  ["is right now", tuesday],
])("a pressed square whose time %s chooses nothing", (_, at) => {
  expect(chosenTime(pressed(at), tuesday)).toBeNull();
});

test("the view opens on tomorrow 9 am, with past squares disabled and one in the tab order", () => {
  const markup = renderToStaticMarkup(
    createElement(SnoozeView, {
      title: "Retry design doc",
      icon: "icon.png",
      now: tuesday,
      onBack: () => {},
      onSnooze: () => {},
    }),
  );
  const squares = [...markup.matchAll(/<button[^>]*aria-pressed[^>]*>/g)].map(([tag]) => tag);
  const labelled = (part: string) =>
    squares.filter((tag) => tag.includes(part)).map((tag) => /aria-label="([^"]*)"/.exec(tag)![1]);

  expect(squares).toHaveLength(21);
  expect(labelled('aria-pressed="true"')).toEqual(["Tomorrow, 9:00 am"]);
  expect(labelled('tabindex="0"')).toEqual(["Tomorrow, 9:00 am"]);
  expect(labelled('disabled=""')).toEqual(["Today, 9:00 am", "Today, 2:00 pm"]);
  expect(markup).toContain(">Snooze until tomorrow, 9:00 am</button>");
});

test("typed words and squares use the times from Settings", () => {
  const times = { morning: 7, afternoon: 13, evening: 19, tonight: 22 };

  expect(chosenTime(firstChoice(tuesday, times), tuesday, times)).toEqual(
    new Date(2026, 11, 30, 7),
  );
  expect(chosenTime(typed("tonight"), tuesday, times)).toEqual(new Date(2026, 11, 29, 22));
});
