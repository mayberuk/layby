---
paths:
  - "extension/src/chrome/**"
  - "extension/src/entrypoints/background.ts"
  - "extension/wxt.config.ts"
---

# Calling Chrome

Chrome stops the background code after about 30 seconds idle and starts it again for the next event. Code that forgets this works in a quick test, then loses tabs in real use.

## Always

- Register every listener straight away inside `main()`, before any `await`. Chrome drops an event if its listener isn't there when the code restarts.
- Use `chrome.alarms` for anything later than now, and create the alarms again on every start. Chrome can lose them, and 30 seconds is the shortest it allows.
- Treat `lastAccessed` as when the person switched to a tab. A restart resets it for tabs never visited since.
- Expect `tabs.remove` to stay pending while a page asks "Leave site?".
- Draw no conclusion from an empty or refused tab query.
- Expect a tab or window to be gone by the time you act on it. Treat that as normal, not as an error.
- When Chrome refuses a tab change because someone is dragging, try again after the drag. Don't drop the change.
- Ask with `permissions.request` first thing inside the click, or Chrome refuses. Read access each time; never save it.
- `scripting.executeScript` with `allFrames` leaves out frames it may not enter, without an error. Compare with `webNavigation.getAllFrames`.
- Expect the helper to be missing, stopped or silent. Everything but sharing has to work without it.
- Read the helper's messages with `readFromHelper`, and never log one. It can hold addresses, titles and rules.
- To spot a link from another app, check for `transitionType` `start_page` without the `forward_back` qualifier. [The experiment](../../docs/DECISIONS.md#what-the-link-experiment-showed) shows why `openerTabId` and history don't work.

## Never

- Keep state only in a variable, or use `setTimeout` for anything that must happen.
- Put feature decisions in `src/chrome/`. It turns Chrome's calls and events into plain data, and the feature decides.
- Ask for host access in the manifest. Page access is optional, and requested when link handling is turned on.

```ts
// ✅ DO: listen first, then load
main() {
  chrome.tabs.onRemoved.addListener(recordClosed);
  void restoreAlarms();
}

// ❌ DON'T: the event that woke Chrome is missed
async main() {
  const settings = await loadSettings();
  chrome.tabs.onRemoved.addListener((id) => recordClosed(id, settings));
}
```
