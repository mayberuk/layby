import { expect, test } from "vite-plus/test";

import { createReader, frame, LONGEST } from "./frames";

const GREETING = { title: "Café Zoë 🎉", from: "Acme" };

function announce(length: number): Buffer {
  return Buffer.from(new Uint32Array([length]).buffer);
}

function framed(text: string): Buffer {
  const bytes = Buffer.from(text);
  return Buffer.concat([announce(bytes.length), bytes]);
}

function reading() {
  const messages: unknown[] = [];
  const broken: string[] = [];
  const read = createReader(
    (raw) => messages.push(raw),
    (why) => broken.push(why),
  );
  return { messages, broken, read };
}

test("the length counts bytes, in the computer's own order", () => {
  // é is 2 bytes and 🎉 is 4, so with both quotes there are 8.
  const bytes = [0x22, 0xc3, 0xa9, 0xf0, 0x9f, 0x8e, 0x89, 0x22];
  expect(frame("é🎉")).toEqual(Buffer.concat([announce(8), Buffer.from(bytes)]));
});

test("a message with accents and emoji survives a split at every byte", () => {
  const whole = frame(GREETING);
  for (let cut = 0; cut <= whole.length; cut++) {
    const { messages, broken, read } = reading();
    read(whole.subarray(0, cut));
    read(whole.subarray(cut));
    expect({ cut, messages, broken }).toEqual({ cut, messages: [GREETING], broken: [] });
  }
});

test("messages that arrive one byte at a time are each read once, in order", () => {
  const { messages, broken, read } = reading();
  for (const byte of Buffer.concat([frame(GREETING), frame(null), frame([2])])) {
    read(Buffer.from([byte]));
  }
  expect(messages).toEqual([GREETING, null, [2]]);
  expect(broken).toEqual([]);
});

test("one chunk can hold two messages and the start of a third", () => {
  const { messages, read } = reading();
  const third = frame("third");

  read(Buffer.concat([frame("first"), frame("second"), third.subarray(0, 6)]));
  expect(messages).toEqual(["first", "second"]);

  read(third.subarray(6));
  expect(messages).toEqual(["first", "second", "third"]);
});

test("a message of exactly 16 MB is read", () => {
  expect(LONGEST).toBe(16_777_216);
  const { messages, broken, read } = reading();
  const text = "a".repeat(16_777_216 - 2);

  read(framed(`"${text}"`));

  expect(broken).toEqual([]);
  expect(messages).toHaveLength(1);
  expect(messages[0] === text).toBe(true);
});

test.each([
  { name: "a length over 16 MB", bad: announce(16_777_217) },
  { name: "text that isn't JSON", bad: framed("{acme") },
  { name: "an empty message", bad: announce(0) },
])("$name breaks the reader once, and nothing after it is read", ({ bad }) => {
  const { messages, broken, read } = reading();

  read(Buffer.concat([frame("before"), bad, frame("after")]));
  read(frame("later"));
  read(bad);

  expect(messages).toEqual(["before"]);
  expect(broken).toEqual([expect.any(String)]);
});

test("a fault in the code handling a message isn't taken for a broken message", () => {
  const broken: string[] = [];
  const read = createReader(
    () => {
      throw new Error("handler failed");
    },
    (why) => broken.push(why),
  );

  expect(() => read(frame(GREETING))).toThrow("handler failed");
  expect(broken).toEqual([]);
});
