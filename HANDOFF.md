# Handoff

**Where things stand, 27 December 2026:** the design is written up and the tools are set up. No features are built. The next job is to settle the open points below with the owner, and **building starts only when they say so**.

## Read in this order

1. [docs/SPEC.md](docs/SPEC.md): what Layby does. Open [docs/mocks/index.html](docs/mocks/index.html) in a browser beside it.
2. [docs/DECISIONS.md](docs/DECISIONS.md): what's settled, what was only suggested, and why.
3. [docs/DESIGN.md](docs/DESIGN.md): how it should look and read.
4. [AGENTS.md](AGENTS.md): commands and code rules.

If they disagree, the spec wins over the mocks, and [its list of differences](docs/SPEC.md#differences-from-the-mocks) says where.

## What works now

- The extension builds, loads in Chromium, and shows the logo and name on the popup and Rules pages.
- `vp check` enforces the three folder rules. Each was tested with a deliberate mistake.
- The helper compiles, prints that it isn't built, and stops.
- GitHub runs the checks, builds and browser tests on every push to `main` and every pull request.
- `vp run mocks` redraws all 24 mocks from the prototype, after its 142 checks pass.

There are no unit tests yet, because there's no behaviour to test. Base UI, Lucide, Valibot and `idb` are installed but unused.

## Settle before building

### 1. Can Layby tell that a link came from another app?

**Yes on Linux.** Chrome labels those page loads `start_page`, and the lookalikes get other labels. [The results](docs/DECISIONS.md#what-the-link-experiment-showed) list every case tried, and [the spec](docs/SPEC.md#8-links-from-other-apps) covers the exceptions.

**Still to do: check on a Mac.** Chrome's source code uses the same path there, but nobody has run it. Log `transitionType` from `webNavigation.onCommitted`, then open links from another app with Chrome in front, behind, minimised and closed. Compare them with a bookmark and a typed address.

**It passes** if links from other apps can be told apart every time. Missing one is better than asking about a tab someone opened themselves.

**If it fails on a Mac,** the choice is the owner's: make the helper the default browser so it sees every link, or leave out the "Wrong profile?" question.

### 2. Look over the new screens

The owner has confirmed the main suggested answers, and [DECISIONS.md](docs/DECISIONS.md) records them. The missing screens are now drawn, but the owner hasn't approved them:

- [First run](docs/mocks/first-run.html)
- Links: [off](docs/mocks/links-off.html), [installing the helper](docs/mocks/links-helper.html), [before Chrome's warning](docs/mocks/links-access.html) and [helper not answering](docs/mocks/links-helper-lost.html)
- [Removing or clearing closed tabs](docs/mocks/closed.html)

Smaller details still marked **(new)** in the spec are suggestions, and can change freely.

To change a screen, edit [docs/prototype/app.js](docs/prototype/app.js) and run `vp run mocks`. To add one, also list its state in [docs/prototype/build.ts](docs/prototype/build.ts) and link it from the spec.

### 3. Smaller open questions

- **How does Layby know a pipeline has finished?** See [open question 2](docs/SPEC.md#open-questions). It's built last, so it can wait.
- **How does it recognise a "You need access" page?** See open question 3. Try titles and addresses first.
- **Does asking for page access while running feel all right?** This hasn't been tried.

## When the owner says build

Follow the [build order](docs/SPEC.md#build-order). It puts finding closed tabs before closing anything, so nobody loses a tab. Steps 2 to 5 don't need the helper.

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
