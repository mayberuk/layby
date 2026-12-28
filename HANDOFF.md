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
- `vp run mocks` redraws all 18 mocks from the prototype, after its 119 checks pass.

There are no unit tests yet, because there's no behaviour to test. Base UI, Lucide, Valibot and `idb` are installed but unused.

## Settle before building

### 1. Can Layby tell that a link came from another app?

This comes first, because the answer could change the design. Chrome has no direct signal for it.

**Try this with throwaway code:** log every new tab's details (`openerTabId`, `pendingUrl`, `active`, the window's focus just before, and the navigation type from `webNavigation`). Then open the same address in each of these ways and compare:

- from another app, with the browser in front, behind, minimised and closed
- from a bookmark, the address bar, a new tab, and "Open in new tab"
- from a restored session, and from another extension

**It passes** if links from other apps can be told apart every time. Missing one is better than asking about a tab someone opened themselves.

**If it fails,** the choice is the owner's: make the helper the default browser so it sees every link, or leave out the "Wrong profile?" question. Test on macOS as well as Linux.

### 2. Confirm the suggested answers

The spec marks these **(new)**. The owner hasn't confirmed them. The ones that change how Layby feels most:

| Question | Suggested answer |
| --- | --- |
| Does time run at night and at weekends? | Yes. A 3-day tab left on Friday can close on Monday |
| What about tabs that are overdue when Chrome starts? | They get 15 more minutes |
| Do tabs playing sound close? | No |
| Are tabs you close yourself listed too? | Yes |
| How many closed tabs are kept? | The latest 10,000 |
| Do rules move tabs between windows? | Never |
| How long does a tab you moved by hand stay put? | Until it closes |
| Are rules shared between profiles? | Yes, through the helper. Tabs stay in their own profile |
| Which systems come first? | macOS and Linux |

Also confirm that leaving out saved half-typed text is right for version 1. The mocks show it, and the spec drops it.

### 3. Draw the missing screens

- Turning on link handling, including a plain explanation before the browser's own warning.
- First run: naming profiles, installing the helper, and choosing starter rules.
- The Links section when the helper is missing or stops answering.
- Removing one closed tab, and clearing them all.

To draw one, change [docs/prototype/app.js](docs/prototype/app.js), add the state to the list in [docs/prototype/build.ts](docs/prototype/build.ts), and run `vp run mocks`. Then link the new mock from the spec.

### 4. Smaller open questions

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
