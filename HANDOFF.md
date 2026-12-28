# Handoff

The popup, closed tabs, search, rules, tab order, automatic closing, dormant tabs and snooze are built, and the helper shares rules between profiles. Move and links are next. The owner approved building all of version 1 on 27 December 2026.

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
- Rules are shared between profiles once the helper is installed, and one line on the Rules page says whether they are. [Sharing](docs/SPEC.md#sharing-between-profiles) and [how to set it up](README.md#share-rules-between-profiles)
- **Not built:** Move, link rules, "Wrong profile?", duplicates, first run, suggestions and snoozing until a pipeline finishes.
- GitHub runs checks, builds and browser tests on pushes to `main` and pull requests.

### What wasn't done

Left for after version 1:

- After you close the last window while Chrome keeps running, as on a Mac, and reopen it, Layby doesn't recognise its Dormant group. The pages still load when clicked, but they don't leave the group.
- A group of yours with the same name as a rule's, where tabs Layby added can be moved later.
- A hand rename of a group, lost when a save fails and Chrome stops the code.

### Review the screens

Run `vp run screens` to see each scene in light and dark. Open one on its own, such as `/tabs`, `/snooze`, `/back`, `/first-week`, `/search`, `/closed`, `/rules`, `/rules-shared`, `/rules-alone`, `/rules-not-answering`, `/rule-editor`, `/rule-new`, `/rule-pin`, `/rules-empty` or `/rules-long`. Add `/dark` for dark mode. [Review page](http://127.0.0.1:5178/)

### What's covered

Flow tests run the real background code on the pretend Chrome. The Chromium tests use throwaway profiles and open the popup and Rules page in browser tabs. They cover recording and snooze across restarts, popup actions and Undo, rules and order moving real tabs, moves by hand, dormant tabs, and closing a page with typed text without a question. [Browser tests](extension/e2e)

One [two-profile test](extension/e2e/profiles.spec.ts) runs the real helper: two profiles join their rules, pass on a new rule and a delete, and a closed one catches up when it opens. It runs in Chromium on Linux. GitHub's Mac job tests the helper, not the extension.

### What wasn't tested

- A real sleep and wake. A person has to: set "Any other tab" to close after 20 minutes, leave two tabs, sleep the computer for half an hour, and check neither closes in the first few minutes after waking. Use a copy whose install date is set back, or the first week hides it.
- macOS and Windows.
- Sharing in Google's own Chrome, or in the extension on macOS. Before relying on it, install the helper, change a rule in one of your profiles and check another.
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

Renaming a profile after the first run isn't drawn. The first week's list and the Rules page's sharing line were built without a mock, so the owner hasn't seen them.

To draw one, change [docs/prototype/app.js](docs/prototype/app.js), add its state to the list in [docs/prototype/build.ts](docs/prototype/build.ts), and run `vp run mocks`. Then link it from the spec. Smaller details still marked **(new)** in the spec are suggestions, and can change freely.

### 4. Smaller open questions

- **How does Layby know a pipeline has finished?** See [open question 2](docs/SPEC.md#open-questions). It's built last, so it can wait.
- **How does it recognise a "You need access" page?** See open question 3. Try titles and addresses first.
- **Does asking for page access while running feel all right?** This hasn't been tried.

## Building the rest

Next are Move, link rules, "Wrong profile?" and already-open links. [Build order](docs/SPEC.md#build-order). The helper already takes `open`, `expect` and `rename` [messages](shared/src/protocol/messages.ts), which the extension doesn't send or act on yet.

**Sharing rules** ([settings](shared/src/settings.ts)):

- [profiles.ts](extension/src/profiles/profiles.ts) talks to the helper. [sharing.ts](extension/src/profiles/sharing.ts) decides what to send and what to keep.
- The whole value with the later `changedAt` wins. Nothing is sent while `changedAt` is 0, and an arriving value that fails `SharedSchema` is ignored.
- `members` lists the profiles whose rules are in a value. If an arriving one misses any of this profile's, [`joinShared`](shared/src/rules/join.ts) joins the two and the result is sent back.
- The install date, a profile's name, tabs, when the computer woke and whether link handling is on stay in their profile.
- Add a field with `v.optional(schema, default)`.
- Pages change settings with an `Edit` through [`applyEdit`](shared/src/rules/edit.ts). Edits made here are saved and sent through [`saveShared`](extension/src/tabs/shared.ts), and another profile's value through `saveArrived`, both inside `keeper.inTurn`. Either counts as an edit, so nothing closes for 15 minutes.
- `settle(page, ["link", "tab"])` checks link rules first.

**Snooze:** `until` is always a time. [`bringBack`](extension/src/features/snooze/bring-back.ts) is the one way a snoozed tab returns. To end a snooze some other way, add an optional `waitsFor` to `SnoozedTabSchema` and to the snoozed half of `LeavingSchema`. `until` is then the latest time it comes back.

**Features:** a [`Feature`](extension/src/tabs/feature.ts) can listen, run a round and answer messages. Add it to [features/index.ts](extension/src/features/index.ts). Move, group and pin tabs only through `arrange`, and close them through `closeTabs` inside `keeper.inTurn`. Only automatic closing passes `"quietly"`.

**Rules page:** its sections are Tabs and Tab order, and "Links from other apps" goes in front as one more `Section`. A link rule is one more action (`profile`) and one more "I open" choice. Start in [words.ts](extension/src/features/rules/words.ts) and the editor, where "I open a tab" is plain text. `rules.html#rule=<id>` opens only tab rules so far, and `#tab=<key>` starts a rule from a tab.

Also:

- Save state as you go and set timers again on startup. Chrome can stop the background code when it's idle. [Chrome rules](.claude/rules/chrome-api.md)
- The prototype keeps everything in memory and uses a pretend clock. Use its behaviour and wording as a guide.

[Testing guide](.claude/docs/TESTING.md)

## Before any public release

These need the owner:

- Choose a licence. There isn't one yet, so others can read the code but not reuse it.
- Shift the lime slightly, because another company uses this exact shade.
- Check the name for trademarks. Only a web search has been done.
