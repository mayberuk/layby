# Decisions

What was chosen, why, and what was turned down. All of it dates from 27 December 2026, when the design was worked out with the owner through prototypes.

**Who decided** matters. "Owner" means settled, so don't reopen it without a new reason. "Suggested" means the design agent chose it and the owner hasn't objected, so it can change more freely. An empty "Turned down" means no real alternative was weighed up.

## Product

| Decision | Why | Turned down | By |
| --- | --- | --- | --- |
| The popup sorts tabs by when they'll close | It answers "what's about to go?" at a glance | Two other prototypes: by group, and one keyboard-driven list | Owner |
| Snooze by typing or with a week grid | Typing is quick, and the grid shows what's possible | Only one of the two, as in the first prototypes | Owner |
| Rules read as sentences, on their own page | People can check what a rule does without learning a syntax. Regular expressions are there for those who want them | | Owner |
| The higher rule wins, one action at a time | One rule can set the group and another the time limit | | Suggested |
| Tabs no rule covers go dormant, then close | They're out of the way before they're gone | | Owner |
| Pinning and tab order are part of rules | The owner wants some sites, such as a calendar, always pinned | | Owner |
| Links from other apps open in a chosen profile | Links from chat kept opening in the wrong one, which was the original complaint | | Owner |
| "Wrong profile?" and "already open" show in a small card inside the page | In tests, the toolbar popup took the keyboard and closed at the first click. The card did neither | The toolbar popup | Owner |
| Page access is asked for only when link handling is turned on | The card needs it, and the browser's warning is alarming, so people who don't use it shouldn't see it | | Suggested |
| A separate helper app connects profiles | Chrome keeps profiles apart, and there's no other way across | | Owner accepted |
| Duplicates must match the whole address | What follows `?` often makes it a different page | | Suggested |
| Half-typed text isn't saved in version 1 | It would mean reading what people type on every site | Saving it everywhere, as the mocks show | Suggested |

**Known risk, accepted by the owner:** a browser managed by a company may block the helper. Everything except links and moving between profiles works without it.

**Turned down as features:** a Slack integration, a morning window, a "production is red" warning, ticket bundles and a weekly summary. Layby manages your tabs, not your day.

**Maybe later:** an interrupt key, tabs opened by AI agents, unloading dormant tabs, and saving text on chosen sites.

**Similar extensions:** [Tuck](https://tuckyourtabs.com/) snoozes tabs and closes idle ones, and [Ebb](https://extpose.com/ext/662850/en-US) puts unused tabs in a searchable library. Neither listing mentions sending links to the right profile or rules that group tabs, so those are what set Layby apart.

## Identity

| Decision | Why | Turned down | By |
| --- | --- | --- | --- |
| Named **Layby** | A place at the side of the road to stop for a while | Rideau, a theatre-curtain theme that was too busy | Owner |
| Lime `#E4F222` with near-black | Picked after seeing six colours in the real interface | Marigold, the earlier choice | Owner |
| Side-track logo, mirrored | It also looks like a tab | The same mark facing the other way | Owner |
| Hanken Grotesk and Lucide | Clear at small sizes, and free to bundle | | Suggested |

## Tools

| Decision | Why | Turned down | By |
| --- | --- | --- | --- |
| **Vite+** for building, linting, formatting, types and unit tests | One command and one config file, and the owner likes the Oxc tools it's built on | Bun's bundler and test runner | Owner |
| **Bun** for packages and the helper | Fast, and the helper can share the extension's rule code | Go for the helper, which is still the fallback | Owner |
| **WXT** as the extension framework | Every part has a set place, and it writes the manifest. The owner's earlier extensions had become a mess | Extension.js, which worked but leaves the layout to you | Suggested |
| Folder rules checked by the linter | Structure lasts only if something enforces it | | Suggested |
| **React** with React Compiler | It removes most hand-written performance code. It built and ran in the trial | | Owner |
| **Base UI** with CSS Modules | It handles the hard parts of dropdowns and focus, and has no look of its own to fight | Writing every control ourselves | Suggested |
| A small store for live tabs | Chrome already sends an event for every change | TanStack Query, which is built for fetching from servers | Suggested |
| **Valibot** for stored data and messages | It checks data that the helper or an older version wrote | | Suggested |
| **IndexedDB** through `idb` for closed tabs | Adding one doesn't rewrite a list of 10,000 | Chrome's extension storage, which still holds rules and settings | Suggested |
| Our own search, snooze parsing and dragging | Small, and already working in the prototype | dnd-kit for dragging, which was tried | Suggested |
| **Playwright** with Chromium | It can load an extension | | Suggested |

### What the trial builds showed

Throwaway code, run on Linux in Chromium 161.

| Tried | Result |
| --- | --- |
| Live tab list, styled dropdown, React Compiler, Valibot | All worked, with no console errors |
| Messages to and from a Bun helper | 4 to 10 ms, using about 17 MB of memory |
| Size of the helper file | 40 MB with Bun's experimental `--trim`, which must be built on each system. 161 MB with the standard build |
| Extension opening its own toolbar popup | It took the keyboard, and closed when the page was clicked |
| Card inside the page | Typing stayed in the page, and the card survived clicks |

**Not tried:** macOS, Windows, asking for page access while running, and more than one real profile.
