# Handoff

The popup, closed tabs and search are built. Rules, groups and tab order are next. The owner approved building all of version 1 on 27 December 2026.

## Read in this order

1. [PRODUCT.md](PRODUCT.md): who it's for and what must stay true.
2. [docs/SPEC.md](docs/SPEC.md): what Layby does. Open [docs/mocks/index.html](docs/mocks/index.html) in a browser beside it.
3. [docs/DECISIONS.md](docs/DECISIONS.md): what's settled, what was only suggested, and why.
4. [docs/DESIGN.md](docs/DESIGN.md): how it should look and read.
5. [AGENTS.md](AGENTS.md): commands and code rules. The detail for each folder is in [.claude/rules](.claude/rules).

If they disagree, the spec wins over the mocks, and [its list of differences](docs/SPEC.md#differences-from-the-mocks) says where.

## What works now

- The popup shows open tabs across the profile's normal windows and lets you pin or unpin the current tab.
- Layby records closed tabs and picks up missed changes when Chrome starts again. Search finds open and closed tabs. You can reopen, remove or clear closed entries and undo those actions. [Popup and closed tabs spec](docs/SPEC.md#1-the-popup)
- The Rules page and the helper are still stubs. GitHub runs checks, builds and browser tests on pushes to `main` and pull requests.

### Review the popup

Run `vp run screens` to see each scene in light and dark. Open a scene on its own at `/tabs`, `/search`, `/closed`, `/closed-cleared`, `/long` or `/empty`. Add `/dark` for dark mode. [Review page](http://127.0.0.1:5178/)

### What's covered

The Chromium tests use throwaway profiles and open the popup in a browser tab. They cover recording across restarts, switching to a tab in another window, finding a tab and using the popup actions and Undo. [Browser tests](extension/e2e)

A real tab drag and macOS haven't been tried. The flow tests simulate Chrome refusing changes during a drag. [Restart experiment](docs/DECISIONS.md#what-the-restart-experiment-showed)

## Still open

### 1. Can Layby tell that a link came from another app?

**Yes on Linux.** Chrome labels those page loads `start_page`, and the lookalikes get other labels. [The results](docs/DECISIONS.md#what-the-link-experiment-showed) list every case tried, and [the spec](docs/SPEC.md#8-links-from-other-apps) covers the exceptions.

**Still to do: check on a Mac.** Chrome's source code uses the same path there, but nobody has run it. Try a GitHub Mac runner first, because they're free for public repos. Log `transitionType` from `webNavigation.onCommitted`, then open links from another app with Chrome in front, behind, minimised and closed. Compare them with a bookmark and a typed address.

**It passes** if links from other apps can be told apart every time. Missing one is better than asking about a tab someone opened themselves.

**If it fails on a Mac,** the choice is the owner's: make the helper the default browser so it sees every link, or leave out the "Wrong profile?" question.

### 2. Draw two more screens

The owner has confirmed the main suggested answers and approved the screens drawn so far. Two are missing, and neither holds up the first build step:

- The first week's list of tabs Layby would have closed. It's needed before automatic closing is built.
- Renaming a profile after the first run.

To draw one, change [docs/prototype/app.js](docs/prototype/app.js), add its state to the list in [docs/prototype/build.ts](docs/prototype/build.ts), and run `vp run mocks`. Then link it from the spec. Smaller details still marked **(new)** in the spec are suggestions, and can change freely.

### 3. Smaller open questions

- **How does Layby know a pipeline has finished?** See [open question 2](docs/SPEC.md#open-questions). It's built last, so it can wait.
- **How does it recognise a "You need access" page?** See open question 3. Try titles and addresses first.
- **Does asking for page access while running feel all right?** This hasn't been tried.

## Building it

Start with rules, groups and tab order. Automatic closing and snooze follow. The helper can be built alongside them. [Build order](docs/SPEC.md#build-order)

- Use `closeTabs` inside `keeper.inTurn` for every feature that closes a tab. It saves the reason first and checks again before asking Chrome to close. [Closing code](extension/src/tabs/close.ts)
- Chrome switches to pages with unsaved text and asks "Leave site?" when they are closed. Automatic closing has to account for the interruption. [What Chrome allows](docs/SPEC.md#what-chrome-allows)
- Save state as you go and set timers again on startup. Chrome can stop the background code when it's idle. [Chrome rules](.claude/rules/chrome-api.md)
- The prototype keeps everything in memory and uses a pretend clock. Use its behaviour and wording as a guide.
- Plan a helper test with more than one real profile. The trial used one. [Trial results](docs/DECISIONS.md#what-the-trial-builds-showed)

[Testing guide](.claude/docs/TESTING.md)

## Before any public release

These need the owner:

- Choose a licence. There isn't one yet, so others can read the code but not reuse it.
- Shift the lime slightly, because another company uses this exact shade.
- Check the name for trademarks. Only a web search has been done.
