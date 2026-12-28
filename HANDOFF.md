# Handoff

**Where things stand, 27 December 2026:** the design is written up and the tools are set up. No features are built. The owner has approved building all of version 1.

## Read in this order

1. [PRODUCT.md](PRODUCT.md): who it's for and what must stay true.
2. [docs/SPEC.md](docs/SPEC.md): what Layby does. Open [docs/mocks/index.html](docs/mocks/index.html) in a browser beside it.
3. [docs/DECISIONS.md](docs/DECISIONS.md): what's settled, what was only suggested, and why.
4. [docs/DESIGN.md](docs/DESIGN.md): how it should look and read.
5. [AGENTS.md](AGENTS.md): commands and code rules. The detail for each folder is in [.claude/rules](.claude/rules).

If they disagree, the spec wins over the mocks, and [its list of differences](docs/SPEC.md#differences-from-the-mocks) says where.

## What works now

- The extension builds, loads in Chromium, and shows the logo and name on the popup and Rules pages.
- `vp check` enforces the three folder rules and refuses network calls. Each was tested with a deliberate mistake.
- The helper compiles, prints that it isn't built, and stops.
- GitHub runs the checks, builds and browser tests on every push to `main` and every pull request.
- `vp run mocks` redraws all 24 mocks from the prototype, after its 142 checks pass.

There are no unit tests yet, because there's no behaviour to test. Base UI, Lucide, Valibot and `idb` are installed but unused.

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

Version 1 lands in three stages, in the spec's [build order](docs/SPEC.md#build-order). Each is useful alone:

1. The popup, closed tabs and search (step 2). Finding tabs comes first, so nobody loses one when closing arrives.
2. Rules, automatic closing and snooze (steps 3 to 5). The helper is built beside them, because they don't need it.
3. Links, moving tabs between profiles, first run and suggestions (steps 6 and 7).

[TESTING.md](.claude/docs/TESTING.md) covers how it's tested.

Things that will catch you out:

- Chrome stops the background code after about 30 seconds idle. Save state at once, and set timers again on every start.
- Changing tabs fails while someone is dragging one. Wait and try again.
- The prototype keeps everything in memory and uses a pretend clock. Take its rules and wording, not its structure.
- Test the helper with real profiles early. Only messages to one profile have been tried.

## Before any public release

These need the owner:

- Choose a licence. There isn't one yet, so others can read the code but not reuse it.
- Shift the lime slightly, because another company uses this exact shade.
- Check the name for trademarks. Only a web search has been done.
