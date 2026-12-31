# Handoff

The popup, closed tabs, search, rules, tab order, automatic closing, dormant tabs, snooze, Move, links from other apps, first run and sharing rules between profiles are built. Version 2 adds search across profiles, a choice for any other link, closing duplicates, a Settings page, updates that take one command and a helper that says how it's doing. What's left is listed under [What works now](#what-works-now). The owner approved building all of version 1 on 27 December 2026, and version 2 afterwards.

## Read in this order

1. [PRODUCT.md](PRODUCT.md): who it's for and what must stay true.
2. [docs/SPEC.md](docs/SPEC.md): what Layby does. Open [docs/mocks/index.html](docs/mocks/index.html) in a browser beside it.
3. [docs/DECISIONS.md](docs/DECISIONS.md): what's settled, what was only suggested, and why.
4. [docs/DESIGN.md](docs/DESIGN.md): how it should look and read.
5. [AGENTS.md](AGENTS.md): commands and code rules. The detail for each folder is in [.claude/rules](.claude/rules).

If they disagree, the spec wins over the mocks, and [its list of differences](docs/SPEC.md#differences-from-the-mocks) says where.

## What works now

- The popup lists open tabs by when they'll close, with Snooze, Keep, Pin and Move for the current tab, snoozed tabs, and the first week's list. [Popup spec](docs/SPEC.md#1-the-popup)
- Closed and snoozed tabs can be searched and reopened, with Undo. [Finding tabs](docs/SPEC.md#3-finding-closed-tabs)
- Settings (the popup's gear) has six panes: Closing, Rules, Links, Snooze, Profiles, and Shortcuts and data. Its Rules pane writes rules that group, pin, place and time tabs, and sets the tab order. [Rules](docs/SPEC.md#5-rules)
- Unused tabs go dormant and then close. **A draft is never closed without asking:** an overdue tab with typed text, or one Layby can't check, waits in the popup for Close all or Keep all. Without website access that's every overdue tab. [Typed text](docs/SPEC.md#typed-text)
- Move sends the current tab to another profile, with Undo. [Moving a tab](docs/SPEC.md#moving-a-tab)
- Snooze takes typed times or the week grid, and Alt+S opens it. [Snooze](docs/SPEC.md#4-snooze)
- Rules are shared between profiles once the helper is installed, and one line in Settings says whether they are. [Sharing](docs/SPEC.md#sharing-between-profiles) and [how to set it up](README.md#share-rules-between-profiles)
- With links turned on in Settings' Links pane, a link from another app opens in the profile its rule names, goes to the tab that already shows it, or asks "Wrong profile?". The question shows in a card on the page with website access, and in the popup with a mark on the icon. [Links](docs/SPEC.md#8-links-from-other-apps) and [how to set it up](README.md#open-links-in-the-right-profile)
- A new install opens a first-run page that suggests rules from the open tabs, and **Suggest rules** in Settings opens it again. [First run](docs/SPEC.md#10-first-run)
- Of two copies of a page, the one used less recently closes after an unused hour, with Undo. It can be switched off, as can closing altogether.
- Search finds open tabs in your other profiles too, and shows one where it is. Each profile can stop being findable.
- A link no rule names can go to the profile chosen for **Any other link**.
- Layby reloads by itself once its files are replaced. The helper installs and updates with one command from the latest GitHub release, and `layby-helper check` says what's wrong. [The helper](helper/README.md)
- **Left out of version 2:** "Close these sooner?" and snoozing until a pipeline finishes.
- GitHub runs checks, builds and browser tests on pull requests and pushes to `main`. They are skipped for docs-only changes, and on `main` when the same code already passed on the pull request. `ci-ok` is the check that always reports.

### What wasn't done

Left for later:

- After you close the last window while Chrome keeps running, as on a Mac, and reopen it, Layby doesn't recognise its Dormant group. The pages still load when clicked, but they don't leave the group.
- A group of yours with the same name as a rule's, where tabs Layby added can be moved later.
- A hand rename of a group, lost when a save fails and Chrome stops the code.
- Link rules can't look at the page's title yet.
- A page that draws its text on a canvas may show as holding nothing, and then closes. Ticked boxes, choices from lists, dates and chosen files aren't looked at.
- A page that redirects itself, by script or meta refresh, is decided on the first page and can end up open in both profiles.
- A redirecting link can end up open in both profiles when the other profile has no window and its Links switch is off. Nothing is lost.
- When a link redirects and only the clicked address matched its rule, that rule's group, pin and time limit aren't applied in the other profile.
- A link that works only once may fail in the other profile, because this one loaded it first. Closed tabs here keeps the page this tab showed.
- Rarely, when Layby is busy, a page opened in the same tab just after a link can be judged in the link's place.

### Review the screens

Run `vp run screens` to see each scene in light and dark. Open one on its own, such as `/tabs`, `/snooze`, `/back`, `/first-week`, `/search`, `/closed`, `/question-wrong`, `/question-moved`, `/question-saved`, `/question-open`, `/card-wrong`, `/card-no-access`, `/card-moved`, `/card-saved`, `/card-open`, `/links-helper`, `/links-on`, `/links-helper-lost`, `/rules`, `/rules-shared`, `/rules-alone`, `/rules-not-answering`, `/rule-editor`, `/rule-new`, `/rule-pin`, `/rules-empty` or `/rules-long`. Add `/dark` for dark mode. [Review page](http://127.0.0.1:5178/)

### What's covered

Flow tests run the real background code on the pretend Chrome. The Chromium tests use throwaway profiles and open the popup and Settings in browser tabs. They cover recording and snooze across restarts, popup actions and Undo, rules and order moving real tabs, moves by hand, dormant tabs, keeping a page with typed text open and asking, also for editors that keep their text box empty (a real CodeMirror 5 was tried once on 30 December), turning on website access, and first run. [Browser tests](extension/e2e)

Two sets of tests run two profiles with the real helper, in Chromium on Linux. In [one](extension/e2e/profiles.spec.ts), the profiles join their rules, pass on a new rule and a delete, and a closed one catches up when it opens. In [the other](extension/e2e/links-profiles.spec.ts), a link with a rule opens once in the other profile, also when that one has no window, and stays when links are off. Others cover [Move](extension/e2e/move.spec.ts), [the card and already-open links](extension/e2e/questions.spec.ts), and, on the build as installed with no website access, [sharing, a link rule, Move and a waiting overdue tab](extension/e2e/without-access.spec.ts). GitHub's Mac job tests the helper, not the extension. Search across profiles has a browser test with a stand-in helper, and the self-reload one with real replaced files.

The upgrade from version 1 was tried once by hand, on Linux in Chromium and Helium. Rules, link rules, closed tabs and snoozed tabs were kept, both profiles showed their own names, search found a tab in the other one and `layby-helper check` found nothing wrong. After version 2.0.0 was released on 30 December, its install command and extension zip were checked from GitHub on Linux and on GitHub's Apple silicon and Intel Macs. Not tried: the upgrade on macOS. From the next tag, the release workflow builds the extension zip and publishes it too. That has been run only on Linux with a stand-in for `gh`.

### What wasn't tested

- A real sleep and wake. A person has to: set "Any other tab" to close after 20 minutes, leave two tabs, sleep the computer for half an hour, and check neither closes in the first few minutes after waking. Use a copy whose install date is set back, or the first week hides it.
- macOS and Windows.
- Chrome's real question about website access, and access given while Layby runs. No test can press Allow, so the tests stand in for the question or start with access given.
- The card and the typed text check on real websites, including editors such as those in chat and documents.
- A real click in a chat or mail app. The tests start Chromium again with the address, which is what those apps do.
- Sharing and links in Google's own Chrome, or in the extension on macOS. Before relying on it, install the helper, change a rule in one of your profiles and check another, then click a link that has a rule.
- Pressing Alt+S. Tests can't press a browser shortcut.
- Pressing a tab in an open Dormant group with a real pointer. Chrome should refuse changes while the button is down, and the tab should leave about a second later.
- A real tab drag against the built extension. The [throwaway experiment](docs/DECISIONS.md#what-the-closing-and-moving-experiment-showed) used a real pointer, and the flow tests simulate the refusal.
- Which kinds of page Chrome refuses to unload.

## Still open

### 1. Can Layby tell that a link came from another app?

**Yes on Linux, and on a Mac in the cases tried.** Chrome labels those page loads `start_page`, and the lookalikes get other labels. [The results](docs/DECISIONS.md#what-the-link-experiment-showed) list every case tried, and [the spec](docs/SPEC.md#8-links-from-other-apps) covers the exceptions.

GitHub's Mac job opens a link from another app with the browser open and closed, and [both get that label](helper/README.md#what-was-tried-and-what-wasnt). A click in a page doesn't.

**Still to add for a Mac:** the browser behind or minimised, a bookmark and a typed address.

**It passes** if links from other apps can be told apart every time. Missing one is better than asking about a tab someone opened themselves.

**If one of those fails on a Mac,** the choice is the owner's: make the helper the default browser so it sees every link, or leave out the "Wrong profile?" question.

### 2. Draw the missing screens

Renaming a profile after the first run isn't drawn. The first week's list, the sharing line in Settings, **Ready to close**, the question in the popup and the **Suggest rules** button were built without a mock, so the owner hasn't seen them in one.

To draw one, change [docs/prototype/app.js](docs/prototype/app.js), add its state to the list in [docs/prototype/build.ts](docs/prototype/build.ts), and run `vp run mocks`. Then link it from the spec. Smaller details still marked **(new)** in the spec are suggestions, and can change freely.

### 3. Smaller open questions

- **How does Layby know a pipeline has finished?** See [open question 2](docs/SPEC.md#open-questions). It's built last, so it can wait.
- **Is the title enough to recognise a "You need access" page?** See open question 3. It hasn't been tried on real sites.
- **Does asking for page access while running feel all right?** This hasn't been tried.

## Building the rest

Next are "Close these sooner?" and snoozing until a pipeline finishes. [Build order](docs/SPEC.md#build-order). The helper also takes a `rename` [message](shared/src/protocol/messages.ts), which the extension doesn't send.

**Links:**

- [arrivals.ts](extension/src/tabs/arrivals.ts) saves an `arrival` on a tab whose page came from another app. The [links round](extension/src/features/links/feature.ts) takes it away and sets `fromApp` in one save, and sends the tab if [`decide`](extension/src/features/links/decide.ts) names a profile.
- [`sendTab`](extension/src/profiles/send-tab.ts) asks the other profile and closes the tab once it answers `done`. Link rules, Move and the card all use it. Call it outside `keeper.inTurn`, because an answer can take a minute.
- A question for the person is saved as `question` on the tab's record. The [questions round](extension/src/features/questions/feature.ts) shows it as a card or marks the icon, and drops it once the page has gone.
- An overdue tab that waits has `waiting` on its record. The [closing round](extension/src/features/closing/round.ts) sets it after [`typedText`](extension/src/chrome/typed.ts).
- [receive.ts](extension/src/profiles/receive.ts) opens pages sent here. Its round runs before the links round, so a page this profile was started with isn't sent on.

**Sharing rules** ([settings](shared/src/settings.ts)):

- [profiles.ts](extension/src/profiles/profiles.ts) talks to the helper. [sharing.ts](extension/src/profiles/sharing.ts) decides what to send and what to keep.
- The whole value with the later `changedAt` wins. Nothing is sent while `changedAt` is 0, and an arriving value that fails `SharedSchema` is ignored.
- `members` lists the profiles whose rules are in a value. If an arriving one misses any of this profile's, [`joinShared`](shared/src/rules/join.ts) joins the two and the result is sent back.
- The install date, a profile's name, tabs, when the computer woke and whether link handling is on stay in their profile.
- Add a field with `v.optional(schema, default)`.
- Pages change settings with an `Edit` through [`applyEdit`](shared/src/rules/edit.ts). Edits made here are saved and sent through [`saveShared`](extension/src/tabs/shared.ts), and another profile's value through `saveArrived`, both inside `keeper.inTurn`. Either counts as an edit, so nothing closes for 15 minutes.
- `settle(page, ["link", "tab"])` checks link rules first.

**Snooze:** `until` is always a time. [`bringBack`](extension/src/features/snooze/bring-back.ts) is the one way a snoozed tab returns. To end a snooze some other way, add an optional `waitsFor` to `SnoozedTabSchema` and to the snoozed half of `LeavingSchema`. `until` is then the latest time it comes back.

**Features:** a [`Feature`](extension/src/tabs/feature.ts) can listen, run a round and answer messages, inside `inTurn` with `answer` or outside it with `direct`. Add it to [features/index.ts](extension/src/features/index.ts). Move, group and pin tabs only through `arrange`, and close them through `closeTabs` inside `keeper.inTurn`. Only automatic closing passes `"quietly"`.

**Settings** (`rules.html`, the old Rules address, which opens at Rules): [Settings.tsx](extension/src/entrypoints/rules/Settings.tsx) holds the panes and `#pane=<name>` opens one. Both rule lists are one [`RuleList`](extension/src/features/rules/RuleList.tsx), told which kind to show. `rules.html#rule=<id>` opens a rule, and `#tab=<key>` starts a rule from a tab.

Also:

- Save state as you go and set timers again on startup. Chrome can stop the background code when it's idle. [Chrome rules](.claude/rules/chrome-api.md)
- The prototype keeps everything in memory and uses a pretend clock. Use its behaviour and wording as a guide.

[Testing guide](.claude/docs/TESTING.md)

## Before any public release

These need the owner:

- Choose a licence. There isn't one yet, so others can read the code but not reuse it.
- Shift the lime slightly, because another company uses this exact shade.
- Check the name for trademarks. Only a web search has been done.
