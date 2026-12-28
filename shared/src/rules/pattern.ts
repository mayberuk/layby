// A person's pattern can take the built-in engine exponential time. This one follows every
// possibility at once, so the time is at most text length times pattern size.

export type Pattern =
  | { ok: true; test(text: string): boolean }
  | { ok: false; why: "unfinished" | "unsupported" };

const LONGEST_SOURCE = 1000;
const MOST_STEPS = 2000;
const LONGEST_TEXT = 5000;

type Has = (code: number) => boolean;
type At = "start" | "end" | "edge" | "inside";
type Node =
  | { set: Has; not?: boolean }
  | { at: At }
  | { all: Node[] }
  | { any: Node[] }
  | { repeat: Node; min: number; max: number };
/** Targets are relative to the step, so a fragment can be copied to write out a repeat. */
type Step =
  | { do: "set"; has: Has; not: boolean }
  | { do: "split"; a: number; b: number }
  | { do: "jump"; by: number }
  | { do: "at"; at: At }
  | { do: "end" };

const like =
  (one: RegExp): Has =>
  (code) =>
    one.test(String.fromCharCode(code));
const isWord = like(/\w/);
const isDigit = like(/\d/);
const isSpace = like(/\s/);
const notLineEnd = like(/./);
const is =
  (wanted: number): Has =>
  (code) =>
    code === wanted;

const CLASSES = new Map<string, Has>([
  ["d", isDigit],
  ["D", (code) => !isDigit(code)],
  ["w", isWord],
  ["W", (code) => !isWord(code)],
  ["s", isSpace],
  ["S", (code) => !isSpace(code)],
]);
const CONTROLS = new Map([
  ["n", 10],
  ["r", 13],
  ["t", 9],
  ["f", 12],
  ["v", 11],
]);

// The i flag without u compares upper-case forms, and never turns a non-ASCII character into ASCII.
function upper(code: number): number {
  const up = String.fromCharCode(code).toUpperCase();
  if (up.length !== 1) return code;
  const to = up.charCodeAt(0);
  return code >= 128 && to < 128 ? code : to;
}

let families: Map<number, number[]> | undefined;

/** Every character the i flag treats as the same as this one. */
function familyOf(code: number): number[] {
  if (!families) {
    families = new Map();
    for (let other = 0; other <= 0xffff; other++) {
      const key = upper(other);
      if (key === other) continue;
      let family = families.get(key);
      if (!family) families.set(key, (family = upper(key) === key ? [key] : []));
      family.push(other);
    }
  }
  return families.get(upper(code)) ?? [code];
}

/** Reads a source the built-in engine has already accepted, and throws on what isn't supported. */
function parse(source: string): Node {
  let next = 0;

  const match = (sticky: RegExp) => {
    sticky.lastIndex = next;
    const found = sticky.exec(source);
    if (found) next = sticky.lastIndex;
    return found;
  };

  const choice = (): Node => {
    const options = [sequence()];
    while (match(/\|/y)) options.push(sequence());
    return { any: options };
  };

  const sequence = (): Node => {
    const parts: Node[] = [];
    while (next < source.length && source[next] !== "|" && source[next] !== ")") {
      parts.push(repeated(atom()));
    }
    return { all: parts };
  };

  const repeated = (node: Node): Node => {
    const found = match(/[*+?]|\{(\d+)(,(\d*))?\}/y);
    if (!found) return node;
    const [sign, least, comma, most] = found;
    let min = sign === "+" ? 1 : 0;
    let max = sign === "?" ? 1 : Infinity;
    if (least !== undefined) {
      min = Number(least);
      max = comma === undefined ? min : most ? Number(most) : Infinity;
    }
    match(/\?/y);
    return { repeat: node, min, max };
  };

  const atom = (): Node => {
    const char = source[next++]!;
    if (char === "^") return { at: "start" };
    if (char === "$") return { at: "end" };
    if (char === ".") return { set: notLineEnd };
    if (char === "[") return set();
    if (char === "(") return group();
    if (char !== "\\") return { set: is(char.charCodeAt(0)) };
    if (match(/b/y)) return { at: "edge" };
    if (match(/B/y)) return { at: "inside" };
    const escaped = escape();
    return { set: typeof escaped === "number" ? is(escaped) : escaped };
  };

  const group = (): Node => {
    if (source[next] === "?" && !match(/\?:|\?<(?![=!])[^>]*>/y)) throw new Error("unsupported");
    const inner = choice();
    next++;
    return inner;
  };

  const escape = (): number | Has => {
    const hex = match(/x([0-9a-f]{2})|u([0-9a-f]{4})/iy);
    if (hex) return parseInt((hex[1] ?? hex[2])!, 16);
    if (match(/0(?!\d)/y)) return 0;
    if (match(/[0-9ckpP]/y)) throw new Error("unsupported");
    const char = source[next++]!;
    return CLASSES.get(char) ?? CONTROLS.get(char) ?? char.charCodeAt(0);
  };

  const member = (): number | Has => {
    const char = source[next++]!;
    if (char !== "\\") return char.charCodeAt(0);
    return match(/b/y) ? 8 : escape();
  };

  const set = (): Node => {
    const not = match(/\^/y) !== null;
    const members: Has[] = [];
    const add = (one: number | Has) => members.push(typeof one === "number" ? is(one) : one);
    while (!match(/\]/y)) {
      const from = member();
      if (!match(/-(?!\])/y)) {
        add(from);
        continue;
      }
      const to = member();
      if (typeof from === "number" && typeof to === "number") {
        members.push((code) => code >= from && code <= to);
      } else {
        // Beside a class such as \d, the hyphen is an ordinary character.
        add(from);
        add("-".charCodeAt(0));
        add(to);
      }
    }
    return { set: (code) => members.some((has) => has(code)), not };
  };

  return choice();
}

function limited(steps: Step[]): Step[] {
  if (steps.length > MOST_STEPS) throw new Error("unsupported");
  return steps;
}

function compile(node: Node): Step[] {
  if ("set" in node) return [{ do: "set", has: node.set, not: node.not ?? false }];
  if ("at" in node) return [{ do: "at", at: node.at }];
  if ("all" in node) {
    const all: Step[] = [];
    for (const part of node.all) limited(all).push(...compile(part));
    return limited(all);
  }
  if ("any" in node) {
    let rest = compile(node.any.at(-1)!);
    for (let i = node.any.length - 2; i >= 0; i--) {
      const first = compile(node.any[i]!);
      rest = limited([
        { do: "split", a: 1, b: first.length + 2 },
        ...first,
        { do: "jump", by: rest.length + 1 },
        ...rest,
      ]);
    }
    return rest;
  }
  const body = compile(node.repeat);
  // Repeating nothing adds no steps, so the limit would never stop a huge count.
  if (body.length === 0) return body;
  const required: Step[] = [];
  for (let i = 0; i < node.min; i++) limited(required).push(...body);
  let optional: Step[] = [];
  if (node.max === Infinity) {
    optional = [
      { do: "split", a: 1, b: body.length + 2 },
      ...body,
      { do: "jump", by: -(body.length + 1) },
    ];
  } else {
    for (let i = node.min; i < node.max; i++) {
      optional = limited([
        { do: "split", a: 1, b: body.length + optional.length + 1 },
        ...body,
        ...optional,
      ]);
    }
  }
  return limited([...required, ...optional]);
}

function holds(at: At, text: string, position: number): boolean {
  if (at === "start") return position === 0;
  if (at === "end") return position === text.length;
  // Outside the text, charCodeAt gives NaN, which is not a word character.
  const edge = isWord(text.charCodeAt(position - 1)) !== isWord(text.charCodeAt(position));
  return edge === (at === "edge");
}

function run(steps: Step[], text: string): boolean {
  // The position each step was last entered at, plus one.
  const entered = new Int32Array(steps.length);
  let waiting: number[] = [];
  for (let position = 0; position <= text.length; position++) {
    const due = waiting;
    due.push(0);
    waiting = [];
    const family = position < text.length ? familyOf(text.charCodeAt(position)) : null;
    while (due.length > 0) {
      const i = due.pop()!;
      if (entered[i] === position + 1) continue;
      entered[i] = position + 1;
      const step = steps[i]!;
      if (step.do === "end") return true;
      if (step.do === "split") due.push(i + step.a, i + step.b);
      else if (step.do === "jump") due.push(i + step.by);
      else if (step.do === "at") {
        if (holds(step.at, text, position)) due.push(i + 1);
      } else if (family && family.some(step.has) !== step.not) waiting.push(i + 1);
    }
  }
  return false;
}

/** Reads a regular expression that ignores capitals. It never throws. */
export function readPattern(source: string): Pattern {
  if (source.length > LONGEST_SOURCE) return { ok: false, why: "unsupported" };
  try {
    RegExp(source, "i");
  } catch {
    return { ok: false, why: "unfinished" };
  }
  try {
    const steps: Step[] = [...compile(parse(source)), { do: "end" }];
    return { ok: true, test: (text) => run(steps, text.slice(0, LONGEST_TEXT)) };
  } catch {
    return { ok: false, why: "unsupported" };
  }
}
