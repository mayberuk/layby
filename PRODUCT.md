# Product

<!-- impeccable:product-schema 1 -->

What Layby is for and what must stay true. Behaviour is in [docs/SPEC.md](docs/SPEC.md), and looks and wording are in [docs/DESIGN.md](docs/DESIGN.md).

## Platform

web

## Users

Technical people with more than one Chrome profile, dozens of open tabs, and links arriving all day from chat and email. They keep tabs open because each one is a to-do, a reminder, or something they're afraid to lose.

They're comfortable with a terminal command and can use a regular expression, though neither is needed for the main features. Other people are welcome to use Layby, but don't drive decisions.

## Product Purpose

Layby makes closing a tab cost nothing. Unused tabs close by themselves and can be found again, snoozed tabs come back, and rules sort the rest. It's working when someone stops tending their tabs and doesn't worry about losing one.

## Positioning

Layby sends links from other apps to the right Chrome profile, and groups, places and closes tabs by rules that read as sentences. The similar extensions we looked at, Tuck and Ebb, mention neither.

## Operating Context

- Glanced at many times a day through one toolbar icon, in the middle of other work.
- Runs separately in each Chrome profile. A helper app on the computer connects them.
- macOS and Linux come first.
- A browser managed by a company may block the helper. Everything except links and moving between profiles works without it.

## Capabilities and Constraints

- Nothing closes in the first week. Layby shows what it would have closed, so people can fix their rules first.
- Pinned, kept, current and playing tabs never close, and neither does the last open tab.
- Nothing leaves the computer: no account, server, network requests or usage tracking.
- Access to web pages is asked for only when someone turns on link handling or checks for typed text, after a plain explanation.
- Half-typed text isn't saved in version 1.
- **Undecided:** how Layby knows a pipeline has finished, and how it recognises a "You need access" page.
- **Unchecked:** spotting links from other apps works on Linux, but hasn't been tried on a Mac.

## Brand Commitments

- The name Layby: a place at the side of the road to stop for a while.
- The side-track logo, and lime with near-black. The lime shifts slightly before any public release.
- A calm, plain voice that says what will happen.
- Product words, used the same way everywhere: snooze, keep, pin, move, dormant, closed tabs, profile.

## Evidence on Hand

- A clickable prototype with made-up tabs, in [docs/mocks](docs/mocks/index.html).
- Results from throwaway trials, in [docs/DECISIONS.md](docs/DECISIONS.md#what-the-trial-builds-showed).
- There are no users, reviews, testimonials or usage figures yet. Don't invent any.

## Product Principles

1. **Finding comes before closing.** Nothing closes unless it can be found again.
2. **The person's own choice wins.** A rule never undoes something done by hand.
3. **Never interrupt.** Nothing takes the keyboard or changes tab unless the person clicked for it.
4. **Undo rather than confirm.**
5. **Look after tabs, not the day.** No chat integrations, summaries, streaks or statistics.

## Accessibility & Inclusion

WCAG 2.2 AA, in light and dark. How to meet it is in [docs/DESIGN.md](docs/DESIGN.md#accessibility).
