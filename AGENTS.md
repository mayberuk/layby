# Layby

A Chrome extension that finds and reopens tabs. Read [HANDOFF.md](HANDOFF.md) first for what's built and what's next. The owner approved building version 1 on 27 December 2026.

## Commands

| Command | Does |
| --- | --- |
| `vp install` | Installs packages with Bun and generates the extension's types |
| `vp check` | Checks formatting, lint and types. Add `--fix` to repair what it can |
| `vp test run` | Runs unit tests once (`*.test.ts` beside the code) |
| `vp run dev` | Builds the extension for development and reloads it as you edit |
| `vp run build` | Builds the extension into `extension/.output/chrome-mv3` |
| `vp run e2e` | Builds, then tests the extension in Chromium. First time: `vp -C extension exec playwright install chromium` |
| `vp run e2e:smoke` | The same, with only the quickest test for each feature |
| `vp run helper` | Compiles the helper into `helper/dist` |
| `vp run helper:install` | Builds the extension and helper, then installs the helper for your browsers |
| `vp run mocks` | Runs the prototype's checks, then redraws `docs/mocks` |
| `vp run screens` | Serves the popup and Rules page review screens with made-up tabs |

Use `vp run dev` and `vp run build`, not `vp dev` and `vp build`. The extension framework, [WXT](https://wxt.dev), has its own build commands, and only the `run` versions call them.

Vite+ docs for the installed version are in `node_modules/vite-plus/docs`. Import test functions from `vite-plus/test`.

## Where code goes

```text
extension/
  src/
    entrypoints/            thin entry files for the background, card/, popup/, rules/ and welcome/
    features/               closed-tabs/, closing/, dormant/, first-week/, links/, move/,
                            open-tabs/, order/, questions/, rules/, search/, settings/, snooze/ and welcome/
    profiles/               sharing the rules with other profiles through the helper
    tabs/                   saved tab records, comparison with Chrome, moving, closing and undo
    ui/                     shared controls and the colours in tokens.css
    chrome/                 calls to Chrome
    testing/                the pretend Chrome and checks run against both browsers
  e2e/                      browser tests and fixtures
  public/icon/              bundled toolbar icons
  screens/                  popup and Rules page review screens
helper/src/                 the program that connects Chrome profiles
shared/src/                 code shared with the helper: settings.ts, protocol/, rules/, closing/ and snooze/
docs/                       spec, decisions and design
  prototype/                source of the clickable prototype
  mocks/                    generated prototype pages and images
.claude/rules/              instructions for each kind of change
.claude/docs/               testing guide
.github/workflows/          checks run by GitHub
```

To add a feature with background code, make a folder in `features/` and add its `Feature` to `features/index.ts`, which lists them in the order they run.

`vp check` enforces these. The owner's earlier extensions became hard to follow, and this is what prevents it.

- Only `extension/src/chrome/` and `entrypoints/background.ts` call Chrome, so features can be tested without a browser.
- A feature never imports from another feature, so each can be changed or removed alone. Shared tab code lives in `tabs/`, shared controls in `ui/`, and code used by both the extension and helper in `shared/`.
- `shared/` is plain TypeScript with no Chrome, React or Bun, because the extension and the helper both run it.

## Rules

Read the one that covers what you're changing. Claude Code loads them by itself.

| Changing | Read |
| --- | --- |
| `extension/src/chrome/`, the background file or the manifest | [chrome-api.md](.claude/rules/chrome-api.md) |
| `extension/src/features/`, `extension/src/profiles/`, `extension/src/tabs/` or `shared/` | [logic.md](.claude/rules/logic.md) |
| A screen, style or label | [interface.md](.claude/rules/interface.md) |
| Any test | [testing.md](.claude/rules/testing.md), and [TESTING.md](.claude/docs/TESTING.md) for which kind and when |
| `helper/` | [helper.md](.claude/rules/helper.md) |
| `docs/`, the README, or the handoff | [docs.md](.claude/rules/docs.md) |

These apply everywhere:

- **Check choices against [PRODUCT.md](PRODUCT.md).** It says who Layby is for and what must stay true.
- **Follow [docs/SPEC.md](docs/SPEC.md) and the mocks.** If behaviour has to change, update the spec in the same commit, so it stays true.
- **Save state straight away.** Chrome stops the background code after about 30 seconds idle, and anything held in memory is lost.
- **Add a permission only with the feature that uses it.** People see each one when they install, and stores question unused ones.
- **Make no network requests and add no tracking.** The spec promises that nothing leaves the computer. `vp check` refuses `fetch` and the like everywhere except the prototype, which isn't product code.
- **Use made-up names in mocks, tests and docs**, such as `acme.example`. This repo is public.
- **Comment only what the code can't say**, such as a Chrome quirk or why the obvious way is wrong.
