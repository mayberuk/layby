# How Layby is tested

Closing the wrong tab, or losing one, is the fault people won't forgive. Most of the effort goes there, and everything else stays quick enough to run after every change.

How to write a single test is in [the testing rules](../rules/testing.md). This file says which kind to write, what already exists to help, and when each check runs.

## Test Commands

- Complete check: CI `ci-ok`
- Lint: `vp check`
- Precheck: `vp check && vp test run --changed={part_base}`
- Unit: `vp test run`
- Smoke: `vp run e2e:smoke`
- Integration: `vp run e2e`
- Rerun: `vp test run --reporter=verbose {files}`
- E2E / on-device: none

`{part_base}` is filled in by dispatch, the tool that runs the build. By hand, use `main`.

## Pick the cheapest kind that would catch the fault

| Kind | Proves | Lives in | Takes |
| --- | --- | --- | --- |
| **Decision** | Rules, time limits, dormancy, order, snooze times and search. Plain data in, plain answer out, with a fixed `now` | `*.test.ts` beside the code | Milliseconds |
| **Flow** | What happens over time: events arrive, the clock moves, Chrome refuses, the background code stops halfway | `*.test.ts` beside the code, using the pretend Chrome | Milliseconds |
| **Browser** | What only Chrome can show: groups, focus, the popup, the page card, restarts | `extension/e2e` | About a second |
| **Profiles** | Two or more real profiles talking through the real helper | `extension/e2e/profiles` | A few seconds |

Start at the top, and move down only when the fault can't happen higher up. A rule with ten cases is ten rows in one decision test, and at most one browser test.

## The pretend Chrome

Flow tests share one small in-memory Chrome, in `extension/src/testing`. It covers only the calls `extension/src/chrome` makes, and it can do what is slow or awkward to cause for real:

- move the clock, and fire the timers that fall due
- stop the background code at a chosen point, then start it with nothing in memory
- refuse a change because someone is dragging a tab
- lose a tab between the decision and the action
- fail to save

**One list of checks runs against both the pretend Chrome and the real one,** in `extension/e2e/same-as-chrome.spec.ts`. If the pretend one drifts, every flow test is worthless. When you add a call to it, add its check in the same commit.

## Faults to test in every feature that changes tabs

Anything that closes, moves, snoozes or reopens a tab gets a flow test for each of these:

1. Saving fails. The tab stays open.
2. The background code stops after saving and before closing. Afterwards the tab is open or listed, never neither, and never listed twice.
3. The tab became pinned, kept, current or audible after its timer was set. It stays open.
4. The tab is already gone. Nothing breaks, and nothing is listed twice.
5. Undo puts back its place, group and state.

## Browser tests

Each of these was tried in Chromium on Linux on 27 December 2026, in a throwaway profile, and worked:

| To do this | Do it this way | Took |
| --- | --- | --- |
| Start a clean browser | A new profile for each test, from `extension/e2e/extension.ts` | 0.14 seconds |
| Fire a timer now | Create the alarm with `when: Date.now()`. The 30-second minimum doesn't apply to an unpacked extension | 28 ms |
| Stop the background code | Call `Target.closeTarget` on the service worker over the debugging connection. The next event starts it with empty memory | |
| Connect a helper | Put its install file in `NativeMessagingHosts` inside the throwaway profile, so nothing touches the home folder | |

- To check what was saved across a stop, call `stopBackground`, then read from an extension page.
- For anything about restarting Chrome, use the `installed` fixture.
- Put data in place through storage. Don't click through five screens to reach the sixth.
- Share nothing between tests, so they can run side by side.
- Tag one test per feature `@smoke`: the one that shows it works at all.
- Never use anyone's own Chrome, profile or home folder.

**macOS:** GitHub's Mac runners are free for public repos. Use one for whatever differs on a Mac, starting with whether links from other apps can be told apart. Ask the owner to check by hand only if a runner can't.

## Screens

A passing test doesn't show that a screen looks right.

- Compare each screen with its mock, in light and dark, with made-up data that includes long titles and an empty list.
- Before a screen is called ready, someone who didn't build it looks at it in the running extension.

## When each check runs

| When | What |
| --- | --- |
| While writing | The tests for the files you're changing |
| Before a commit | Precheck |
| At the end of each step of a plan | Precheck, Unit and Smoke |
| Before a merge | All of those, then Integration once |
| On GitHub | Everything, for each pull request and on `main` |

Start the next piece of work while a check runs.

## Keeping it quick

- **Aim for** under 10 seconds for all decision and flow tests together, and under 60 for all browser tests, on the development machine. Past either, merge or move tests before adding more.
- Report these times, but never fail a run on them. A busy machine would fail at random. To check speed, compare with the version before, taking turns, and report the difference.
- Never wait for a fixed time. Wait for the thing itself.
- A test that fails twice has a cause. Find it before running again, and never add a retry to hide it.
- Delete a test when another would catch the same fault.

## Proving the spec is covered

Every plan lists the "Done when" lines it covers in [the spec](../../docs/SPEC.md), with the test for each. To check a new test, break the code on purpose. If the test still passes, it proves nothing.

## Harness Inventory

- `extension/e2e/extension.ts`: starts Chromium with the built extension in its own profile, and gives the extension's address. Its `panel` fixture is an extension page, `installed` is the extension loaded unpacked, and `stopBackground` stops the background code.
- `extension/e2e/saved.ts`: `putClosed` puts closed tabs into storage.
- `pretendChrome` in `extension/src/testing`: the in-memory Chrome for flow tests. `chromeChecks` is the list both it and the real Chrome must pass.
- `vp run screens`: serves the screens with made-up data, for looking at them.

## Conventions

- New browser tests: `extension/e2e/`
- New shared helpers: `extension/src/testing/` for the pretend Chrome, `extension/e2e/` for the browser

## Policy

- Integration tests required for behavior changes: yes
- Integration test command: `vp run e2e`
- Test Adversary check: warn
- Notes: a decision or flow test is enough when a real browser couldn't behave differently
