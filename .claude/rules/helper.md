---
paths:
  - "helper/**"
---

# The helper

Chrome starts one copy of the helper for each profile and talks to it over standard input and output. One stray character on standard output breaks the connection.

## Always

- Log to standard error with `console.error`.
- Put the length before each message, as 32 bits in the computer's own byte order. Count bytes, not characters, or a title with an accent breaks it.
- Keep each message to Chrome under 1 MB, which is Chrome's limit. Split anything that can grow, such as a list of rules.
- Treat every message as untrusted, and check its shape before using it.
- Exit when standard input closes. Chrome has gone, and a leftover copy would linger.
- Tell Layby which address to expect when starting Chrome with a link. It looks just like a link from another app, and would be moved or asked about again.

## Never

- Use `console.log`.
- Make a network request, or open a port that other computers can reach.
- Store tabs. Only rules, groups, order and time limits are shared between profiles.

```ts
// ✅ DO
console.error("profile connected");

// ❌ DON'T: Chrome reads this as a broken message and disconnects
console.log("profile connected");
```
