# Handoff

The popup, closed tabs, search, rules, tab order, automatic closing, dormant tabs and snooze are built. The helper and links are next. The owner approved building all of version 1 on 27 December 2026.

## Read in this order

1. [PRODUCT.md](PRODUCT.md): who it's for and what must stay true.
2. [docs/SPEC.md](docs/SPEC.md): what Layby does. Open [docs/mocks/index.html](docs/mocks/index.html) in a browser beside it.
3. [docs/DECISIONS.md](docs/DECISIONS.md): what's settled, what was only suggested, and why.
4. [docs/DESIGN.md](docs/DESIGN.md): how it should look and read.
5. [AGENTS.md](AGENTS.md): commands and code rules. The detail for each folder is in [.claude/rules](.claude/rules).

If they disagree, the spec wins over the mocks, and [its list of differences](docs/SPEC.md#differences-from-the-mocks) says where.

## What works now

- The popup lists open tabs by when they'll close, with Snooze, Keep and Pin for the current tab, snoozed tabs, and the first week's list. [Popup spec](docs/SPEC.md#1-the-popup)
- Closed and snoozed tabs can be searched and reopened, with Undo. [Finding tabs](docs/SPEC.md#3-finding-closed-tabs)
- The Rules page writes rules that group, pin, place and time tabs, and sets the tab order. [Rules](docs/SPEC.md#5-rules)
- Unused tabs go dormant and then close. Closing an overdue page doesn't ask first, so **text typed in it is lost**. [Automatic closing](docs/SPEC.md#2-automatic-closing)
- Snooze takes typed times or the week grid, and Alt+S opens it. [Snooze](docs/SPEC.md#4-snooze)
- **Not built:** Move, link rules, "Wrong profile?", duplicates, first run, suggestions and snoozing until a pipeline finishes. Rules aren't shared between profiles yet, and the helper is a stub.
- GitHub runs checks, builds and browser tests on pushes to `main` and pull requests.

### What wasn't done

Left for after version 1:

- After you close the last window while Chrome keeps running, as on a Mac, and reopen it, Layby doesn't recognise its Dormant group. The pages still load when clicked, but they don't leave the group.
- A group of yours with the same name as a rule's, where tabs Layby added can be moved later.
- A hand rename of a group, lost when a save fails and Chrome stops the code.

### Review the screens

Run `vp run screens` to see each scene in light and dark. Open one on its own, such as `/tabs`, `/snooze`, `/back`, `/first-week`, `/search`, `/closed`, `/rules`, `/rule-editor`, `/rule-new`, `/rule-pin`, `/rules-empty` or `/rules-long`. Add `/dark` for dark mode. [Review page](http://127.0.0.1:5178/)

### What's covered

Flow tests run the real background code on the pretend Chrome. The Chromium tests use throwaway profiles and open the popup and Rules page in browser tabs. They cover recording and snooze across restarts, popup actions and Undo, rules and order moving real tabs, moves by hand, dormant tabs, and closing a page with typed text without a question. [Browser tests](extension/e2e)

### What wasn't tested

- A real sleep and wake. A person has to: set "Any other tab" to close after 20 minutes, leave two tabs, sleep the computer for half an hour, and check neither closes in the first few minutes after waking. Use a copy whose install date is set back, or the first week hides it.
- macOS and Windows.
- Pressing Alt+S. Tests can't press a browser shortcut.
- Pressing a tab in an open Dormant group with a real pointer. Chrome should refuse changes while the button is down, and the tab should leave about a second later.
- A real tab drag against the built extension. The [throwaway experiment](docs/DECISIONS.md#what-the-closing-and-moving-experiment-showed) used a real pointer, and the flow tests simulate the refusal.
- Which kinds of page Chrome refuses to unload.

## Still open

### 1. Can Layby tell that a link came from another app?

**Yes on Linux.** Chrome labels those page loads `start_page`, and the lookalikes get other labels. [The results](docs/DECISIONS.md#what-the-link-experiment-showed) list every case tried, and [the spec](docs/SPEC.md#8-links-from-other-apps) covers the exceptions.

**Still to do: check on a Mac.** Chrome's source code uses the same path there, but nobody has run it. Try a GitHub Mac runner first, because they're free for public repos. Log `transitionType` from `webNavigation.onCommitted`, then open links from another app with Chrome in front, behind, minimised and closed. Compare them with a bookmark and a typed address.

**It passes** if links from other apps can be told apart every time. Missing one is better than asking about a tab someone opened themselves.

**If it fails on a Mac,** the choice is the owner's: make the helper the default browser so it sees every link, or leave out the "Wrong profile?" question.

### 2. Should an overdue tab close without asking?

It does now, and loses any text typed in it. The owner hasn't confirmed this. The other choices are to let Chrome ask, or to leave such tabs open. The `"quietly"` argument in [the closing round](extension/src/features/closing/round.ts) is what makes it quiet.

### 3. Draw one more screen

Renaming a profile after the first run isn't drawn. The first week's list was built without a mock, so the owner hasn't seen it.

To draw one, change [docs/prototype/app.js](docs/prototype/app.js), add its state to the list in [docs/prototype/build.ts](docs/prototype/build.ts), and run `vp run mocks`. Then link it from the spec. Smaller details still marked **(new)** in the spec are suggestions, and can change freely.

### 4. Smaller open questions

- **How does Layby know a pipeline has finished?** See [open question 2](docs/SPEC.md#open-questions). It's built last, so it can wait.
- **How does it recognise a "You need access" page?** See open question 3. Try titles and addresses first.
- **Does asking for page access while running feel all right?** This hasn't been tried.

## Building the rest

Next are the helper, then Move, link rules, "Wrong profile?" and already-open links. [Build order](docs/SPEC.md#build-order)

**Sharing rules** ([settings](shared/src/settings.ts)):

- The whole value with the later `changedAt` wins. Send `{ changedAt, value }` through the helper, or nothing while `changedAt` is 0.
- On arrival, check `value` with `SharedSchema` and ignore one that can't be read.
- The install date, a profile's name, tabs, when the computer woke and whether link handling is on stay in their profile.
- Add a field with `v.optional(schema, default)`.
- Pages change settings with an `Edit` through [`applyEdit`](shared/src/rules/edit.ts). Everything is saved through [`saveShared`](extension/src/tabs/shared.ts), inside `keeper.inTurn`. For another profile's value, pass `null` for undo, then run the rounds. It counts as an edit, so nothing closes for 15 minutes.
- `settle(page, ["link", "tab"])` checks link rules first.

**Snooze:** `until` is always a time. [`bringBack`](extension/src/features/snooze/bring-back.ts) is the one way a snoozed tab returns. To end a snooze some other way, add an optional `waitsFor` to `SnoozedTabSchema` and to the snoozed half of `LeavingSchema`. `until` is then the latest time it comes back.

**Features:** a [`Feature`](extension/src/tabs/feature.ts) can listen, run a round and answer messages. Add it to [features/index.ts](extension/src/features/index.ts). Move, group and pin tabs only through `arrange`, and close them through `closeTabs` inside `keeper.inTurn`. Only automatic closing passes `"quietly"`.

**Rules page:** its sections are Tabs and Tab order, and "Links from other apps" goes in front as one more `Section`. A link rule is one more action (`profile`) and one more "I open" choice. Start in [words.ts](extension/src/features/rules/words.ts) and the editor, where "I open a tab" is plain text. `rules.html#rule=<id>` opens only tab rules so far, and `#tab=<key>` starts a rule from a tab.

Also:

- Save state as you go and set timers again on startup. Chrome can stop the background code when it's idle. [Chrome rules](.claude/rules/chrome-api.md)
- The prototype keeps everything in memory and uses a pretend clock. Use its behaviour and wording as a guide.
- Plan a helper test with more than one real profile. The trial used one. [Trial results](docs/DECISIONS.md#what-the-trial-builds-showed)

[Testing guide](.claude/docs/TESTING.md)

## Before any public release

These need the owner:

- Choose a licence. There isn't one yet, so others can read the code but not reuse it.
- Shift the lime slightly, because another company uses this exact shade.
- Check the name for trademarks. Only a web search has been done.
