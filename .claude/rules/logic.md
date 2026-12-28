---
paths:
  - "extension/src/features/**"
  - "extension/src/profiles/**"
  - "extension/src/tabs/**"
  - "shared/src/**"
---

# Feature and shared logic

Closing the wrong tab is the worst thing Layby can do. Decisions stay plain functions, so each one can be tested without a browser or a real clock.

## Always

- Write each decision as a function from data to a result, and pass `now` in. The caller does the work in Chrome.
- Close tabs only through `closeTabs`, which saves why a tab is leaving before it closes. If saving fails, leave the tab open.
- Check that a tab may close at the moment of closing, not only when its timer was set. [The spec](../../docs/SPEC.md#2-automatic-closing) lists the tabs that never close.
- Check stored data and helper messages with Valibot's `safeParse`. An older version may have written them, so on failure keep the raw value and carry on with defaults.
- Settle each action on its own when rules overlap: the highest matching rule that sets that action wins.
- Give every action that changes tabs, rules or closed tabs a way to undo it.
- Save shared settings inside `keeper.inTurn`, through `saveShared` for a change made here, which also sends it, or `saveArrived` for another profile's.

## Never

- Call `Date.now()` or `new Date()` without an argument inside a decision.
- Let a rule move, unpin or regroup a tab the person arranged by hand.
- Copy code from `docs/prototype/`. Take its rules and wording. It keeps everything in memory and uses a pretend clock.

```ts
// ✅ DO: a test can pick any moment
export function isOverdue(tab: OpenTab, limitMs: number, now: number): boolean {
  return now - tab.lastUsed >= limitMs;
}

// ❌ DON'T: reads the clock and acts, so only a browser can test it
export async function closeIfOverdue(tab: OpenTab) {
  if (Date.now() - tab.lastUsed >= LIMIT) await closeTab(tab.id);
}
```
