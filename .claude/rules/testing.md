---
paths:
  - "**/*.test.ts"
  - "**/*.test.tsx"
  - "extension/e2e/**"
---

# Tests

A test earns its place by failing when the behaviour is wrong. Every "Done when" line in [the spec](../../docs/SPEC.md) needs at least one. [TESTING.md](../docs/TESTING.md) says which kind to write and when each check runs.

## Always

- Take expected values from the spec, worked out by hand. Never paste in what the code returned.
- Name a test after the behaviour: "a pinned tab never closes".
- For anything that happens over time, use `pretendChrome` from `extension/src/testing`.
- Test decisions with plain data and a fixed `now`. Keep browser tests for what only Chrome can show, such as groups, focus and restarts.
- Put overlapping rules in rule tests, because that's where mistakes hide.
- Start browser tests from `extension/e2e/extension.ts`, and wait for something visible.

## Never

- Mock the function being tested, or another file in the same feature.
- Wait for a fixed time.
- Trust a browser test about starting Chrome when the extension came from `--load-extension`. It starts too late to see the first tab. Install it with "Load unpacked" for those.

```ts
// ✅ DO: import from Vite+, and take the answer from the spec's snooze table
import { expect, test } from "vite-plus/test";

test("hours before 7 with no am or pm mean the afternoon", () => {
  const tuesday = new Date(2026, 11, 29, 14, 10);
  expect(parseSnooze("fri 2", tuesday)).toEqual(new Date(2027, 0, 1, 14));
});

// ❌ DON'T: passes whether the answer is right or wrong
test("parses", () => {
  expect(parseSnooze("fri 2", tuesday)).toEqual(parseSnooze("fri 2pm", tuesday));
});
```
