import { expect, test } from "vite-plus/test";
import { readPattern } from "./pattern";

const found = (source: string, text: string) => {
  const pattern = readPattern(source);
  return pattern.ok ? pattern.test(text) : pattern.why;
};

const patterns = [
  "a",
  "abc",
  "a.c",
  ".*",
  "^a",
  "c$",
  "^$",
  "^abc$",
  "[a-c]+",
  "[^0-9]",
  "^[^a-z]*$",
  "[]",
  "[^]",
  "[-a]",
  "[a-]",
  "[\\d-z]",
  "[z-\\d]",
  "[\\b]",
  "[\\]\\\\]",
  "[^\\W]",
  "[\\s\\S]",
  "[a\\-c]",
  "\\d+",
  "\\D",
  "\\w+@\\w+",
  "^\\W+$",
  "\\s",
  "^\\S+$",
  "\\bab",
  "ab\\b",
  "\\Bb",
  "(ab)+c",
  "^(?:a|bc)*$",
  "(?<id>\\d{2})-",
  "cat|dog|",
  "^(cat|dog)$",
  "ab*c",
  "ab+c",
  "ab?c",
  "a{3}",
  "^a{2,}$",
  "^a{1,3}b$",
  "a{0}b",
  "a+?b",
  "a??b",
  "a{2,3}?c",
  "a{,3}",
  "a{",
  "x}",
  "]",
  "(a*)*b",
  "(|a)+$",
  "\\.",
  "\\/pay\\/\\d+",
  "a\\nb",
  "a\\rb",
  "a\\tb",
  "\\f|\\v",
  "\\0",
  "\\x41",
  "\\u0041",
  "\\x4",
  "\\u{3}",
  "\\q",
  "é",
  "[à-ö]",
  "σ",
  "s",
  "[^s]",
  "k",
  "ß",
  "µ",
];

const texts = [
  "",
  "a",
  "ABC",
  "abcabc",
  "aaab",
  "xaaac",
  "bcabc",
  "cat",
  "Dog",
  "42-7",
  "me@acme",
  "https://acme.example/pay/471",
  "a.c {x}",
  "a{,3}",
  " \t ",
  "a\nb",
  "a\rb\tc\f\v",
  "\0\b",
  "uuu x4 q",
  "É à Ö",
  "Σς",
  "ſ S",
  "\u212A K ẞ Μ μ",
  "] [ \\ - z",
  "\u2028\u00a0",
];

test.each(patterns)("%j gives the built-in engine's answer on every text", (source) => {
  const builtIn = new RegExp(source, "i");

  expect(texts.map((text) => found(source, text))).toEqual(texts.map((text) => builtIn.test(text)));
});

test("the comparison is wide enough", () => {
  expect(patterns.length).toBeGreaterThanOrEqual(50);
  expect(texts).toHaveLength(25);
});

const long = (letter: string, last = letter) => letter.repeat(4999) + last;

test.each([
  ["^(a+)+$", "5,000 a", long("a"), true],
  ["^(a+)+$", "4,999 a and a b", long("a", "b"), false],
  ["(a|a)*b", "5,000 a", long("a"), false],
  ["(a|a)*b", "4,999 a and a b", long("a", "b"), true],
  ["(x+x+)+y", "5,000 x", long("x"), false],
  ["(x+x+)+y", "4,999 x and a y", long("x", "y"), true],
])("%s on %s is %4$s", (source, _, text, answer) => {
  expect(found(source, text)).toBe(answer);
});

test.each([
  ["the 5,000th character", `${"a".repeat(4999)}b`, true],
  ["the 5,001st character", `${"a".repeat(5000)}b`, false],
])("%s is looked at: %3$s", (_, text, answer) => {
  expect(found("b", text)).toBe(answer);
});

test.each([
  "(?=a)",
  "(?!a)",
  "(?<=a)b",
  "(?<!a)b",
  "(a)\\1",
  "\\2",
  "[\\1]",
  "\\00",
  "(?<x>a)\\k<x>",
  "\\k",
  "\\p{L}",
  "[\\P{L}]",
  "\\cA",
])("%j is unsupported", (source) => {
  expect(readPattern(source)).toEqual({ ok: false, why: "unsupported" });
});

test.each(["(", "a)", "[a-", "[z-a]", "*a", "^*", "a{2,1}", "\\", "(?<=a", "(?<name"])(
  "%j is unfinished",
  (source) => {
    expect(readPattern(source)).toEqual({ ok: false, why: "unfinished" });
  },
);

test.each([
  ["1,000 characters", "a".repeat(1000), true],
  ["1,001 characters", "a".repeat(1001), false],
  ["2,000 steps", "a{2000}", true],
  ["2,001 steps", "a{2001}", false],
  ["nested repeats of 10,000 steps", "(a{100}){100}", false],
  ["a repeat far too large to write out", "a{0,99999999999}", false],
  ["a repeated nothing", "(?:){999999999999}", true],
])("a pattern of %s is read: %3$s", (_, source, ok) => {
  const pattern = readPattern(source);

  expect(pattern.ok ? true : pattern.why).toBe(ok || "unsupported");
});
