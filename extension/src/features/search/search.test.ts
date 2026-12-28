import { expect, test } from "vite-plus/test";
import { find, marks, wordsIn } from "./search";

const retry = {
  title: "Retry backoff",
  url: "https://gitlab.acme.example/pay/471",
  group: { title: "Reviews" },
};
const sale = { title: "Keyboard (on sale) 50*", url: "https://keebshop.example/q1", group: null };
const tabs = [retry, sale];

test.each([
  ["words in any order", "backoff retry", [retry]],
  ["capitals ignored", "RETRY BackOff", [retry]],
  ["a match in the address only", "pay/471", [retry]],
  ["a match in the group only", "reviews", [retry]],
  ["each word in a different place", "reviews 471 retry", [retry]],
  ["one word missing", "retry keyboard", []],
  ["a word running from the title into the address", "backoffgitlab", []],
  ["the hidden start of an address", "https", []],
  ["an opening bracket", "(on", [sale]],
  ["a star", "50*", [sale]],
  ["a dot and a star, which no tab has", ".*", []],
  ["nothing typed", "", []],
  ["only spaces", "   ", []],
])("searching with %s", (_, query, found) => {
  expect(find(tabs, query)).toEqual(found);
});

test("found tabs keep the order they were given in", () => {
  expect(find([sale, retry], "example")).toEqual([sale, retry]);
});

test("a search is trimmed, lowercased and split on spaces", () => {
  expect(wordsIn("  Retry   BACKOFF ")).toEqual(["retry", "backoff"]);
  expect(wordsIn("   ")).toEqual([]);
});

const plain = (text: string) => ({ text, hit: false });
const hit = (text: string) => ({ text, hit: true });

test.each([
  ["one match keeps its capitals", "Retry Backoff", ["backoff"], [plain("Retry "), hit("Backoff")]],
  ["every occurrence", "go to Go", ["go"], [hit("go"), plain(" to "), hit("Go")]],
  [
    "overlapping words",
    "a backoff b",
    ["back", "ckoff"],
    [plain("a "), hit("backoff"), plain(" b")],
  ],
  ["a word overlapping itself", "aaa.", ["aa"], [hit("aaa"), plain(".")]],
  ["a word inside another", "backoff", ["backoff", "ack"], [hit("backoff")]],
  [
    "pattern characters",
    "f(x) * 2",
    ["(x)", "*"],
    [plain("f"), hit("(x)"), plain(" "), hit("*"), plain(" 2")],
  ],
  ["no match", "Retry", ["zzz"], [plain("Retry")]],
  ["no words", "Retry", [], [plain("Retry")]],
])("marking %s", (_, text, words, runs) => {
  expect(marks(text, words)).toEqual(runs);
});
