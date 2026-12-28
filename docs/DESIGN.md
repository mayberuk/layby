# Design

Layby should feel calm and work well. It's a tool people glance at many times a day, so it stays quiet until something needs them.

**The [mocks](SPEC.md#all-mocks) are the target.** This page explains the choices behind them. The colour values live in [`extension/src/ui/tokens.css`](../extension/src/ui/tokens.css), and the sizes are in [`docs/prototype/style.css`](prototype/style.css).

| Light | Dark |
| --- | --- |
| ![The popup in light mode](mocks/tabs.png) | ![The popup in dark mode](mocks/dark.png) |

The review screens show the built popup and Rules page with made-up tabs in light and dark. [Open the review screens](../HANDOFF.md#review-the-screens).

## Principles

1. **Function first.** An earlier version had a full theatre-curtain theme. It was turned down for being far too much. If something is there only to look interesting, leave it out.
2. **Normal things are grey.** Colour means "this is the main action", "this is selected" or "this is a group".
3. **Say what will happen.** The button reads "Snooze until Friday, 2:00 pm", not "Confirm".
4. **Everything can be undone.** Say so in a short message with **Undo**, rather than asking "Are you sure?" first.
5. **Never interrupt.** Nothing takes the keyboard or moves the person to another tab, unless they clicked for it.

## Logo

<img src="logo.svg" alt="The Layby logo" width="64">

A side track leaving the main line, which also looks a little like a browser tab. It's near-black on a lime tile with rounded corners, and always faces this way. The file is [logo.svg](logo.svg), and the toolbar icons in `extension/public/icon` are drawn from it.

## Colour

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--accent` | `#E4F222` | `#E4F222` | Main button, current selection |
| `--on-accent` | `#0C0A08` | `#0C0A08` | Text and icons on lime |
| `--accent-text` | `#5A6100` | `#E4F222` | Lime as text, and the focus outline |
| `--highlight` | `#EEF79A` | `#4D5310` | Matching text in search, "anything" in a pattern |
| `--ink` | `#1C1F22` | `#EAEBED` | Main text |
| `--muted` | `#5A6067` | `#9DA2A9` | Secondary text and icons |
| `--surface` | `#FDFDFD` | `#1A1C1F` | Popup, cards, page |
| `--page` | `#ECEEF0` | `#0F1012` | Behind a surface |
| `--hover` | `#F0F2F4` | `#25282C` | Hovered rows and quiet fills |
| `--line` | `#DFE2E6` | `#303338` | Borders and dividers |

- Never put lime text on a light surface. It's too faint to read, so use `--accent-text`.
- The prototype's checks confirm 4.5:1 contrast or better for the text pairs in both modes.
- Light or dark follows the system. The switch in the prototype is only for looking at both.
- Tab groups use Chrome's own colours, because Chrome allows only nine. Grey is kept for Dormant. A new group takes the first of orange, purple, blue, pink, green, yellow, red and cyan that isn't in use.
- **Before a store release,** shift the lime slightly. Another company already uses this exact shade.

## Type and icons

- **Hanken Grotesk**, bundled with the extension. Text is 14.5px on a 1.45 line, secondary text is 12.5px, and view headings are 15.5px.
- Weight carries the hierarchy: 400 for text, 600 for buttons and labels, 650 for headings.
- Numbers that change, such as time left, use equal-width digits so they don't shift about.
- **Lucide** icons at 16px. Use an icon with a label, unless it's one everyone knows, such as a cross for close.

## Shape and space

- The popup is 372px wide and at most 556px tall.
- Corners are 12px for the popup and cards, and 8px for buttons, inputs and rows.
- Buttons are 34px tall with a thin border and no fill. Only the main button is filled.
- Surfaces are flat. Only things that float, such as the popup, a card or an open editor, have a shadow.
- Use lists with thin dividers rather than boxes inside boxes.

## Patterns

| Pattern | How it works | Mock |
| --- | --- | --- |
| Tab row | Icon, title and one fact on the right, such as time left | [tabs](mocks/tabs.png) |
| Short message | Dark bar at the bottom of the popup, with **Undo** | [pinned](mocks/pinned.png) |
| Link card | 320px, top right of the page, with a thin line counting down 8 seconds. Hovering pauses it | [wrong profile](mocks/link-wrong-profile.png) |
| Rule | A sentence: "Site is **localhost** → **Claude**, closes after 12 hours" | [rules](mocks/rules.png) |
| Rule editor | Finishes the same sentence with dropdowns, and shows live matches beside it | [editor](mocks/rule-editor.png) |
| Snooze grid | Seven days by three times. Typing and pressing stay in step | [snooze](mocks/snooze.png) |
| Order chips | Drag one, or press Left and Right to move the focused chip. Its new place is read out | [rules](mocks/rules.png) |
| Toolbar dot | A lime dot on near-black when a snoozed tab returns. It goes when the popup opens | |
| First week's list | "Closing starts on Monday, 2:00 pm.", then rows like the closed list, each saying why, such as "Unused for 3 days" | No mock |

Dropdowns in the mocks are the browser's own. In the product they're Base UI, styled to look the same.

## Wording

- Plain, short and in sentence case: "Closes tomorrow", "Any other tab", "Always pin this site".
- Use the same word everywhere: **snooze**, **keep**, **pin**, **move**, **dormant**, **closed tabs**, **profile**.
- Name the cause: "Unused for 3 days", not "Closed automatically".
- Show time since last use as "2 h ago".
- When something can't be read, show an example that works.

## Accessibility

The standard is WCAG 2.2 AA.

- Everything works from the keyboard, with a visible outline. Dragging also works with the arrow keys.
- Focus is never hidden behind something else, and anything you can press is at least 24 by 24px.
- Nothing is shown by colour alone. A group always has its name.
- Movement stops for people who ask their system for less of it. The card's countdown still has to work.

## Not wanted

Themes, mascots, badges, streaks, statistics pages, weekly summaries, or a page that has to stay open.
