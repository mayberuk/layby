---
paths:
  - "extension/src/**/*.tsx"
  - "extension/src/**/*.css"
  - "extension/src/entrypoints/**/*.html"
---

# Interface

Read [docs/DESIGN.md](../../docs/DESIGN.md) before changing a screen, and open its mock from [the spec](../../docs/SPEC.md#all-mocks). The mocks are what the owner approved.

## Always

- Style with a CSS Module beside the component, and take every colour from `ui/tokens.css`. If a colour is missing, add it there for light and dark.
- Use Base UI for dropdowns, dialogs and menus. It handles focus and the keyboard.
- Import Lucide icons one by one from `lucide-react`, at 16px.
- Meet WCAG 2.2 AA. Every action works from the keyboard, focus is never hidden behind something, and pressable things are at least 24 by 24px.
- Say what a button does: "Snooze until Friday, 2:00 pm", not "Confirm". Offer **Undo** instead of asking first.
- Read live tabs with `useSyncExternalStore`.

## Never

- Add `useMemo`, `useCallback` or `memo` for speed. React Compiler does that. Use one only when an effect needs a value to stay the same, and say so in a comment.
- Show anything by colour alone, or put lime text on a light surface.
- Add badges, streaks, statistics or decoration.

```css
/* ✅ DO */
.closes {
  color: var(--muted);
}

/* ❌ DON'T: stays grey-on-grey in dark mode */
.closes {
  color: #5a6067;
}
```
