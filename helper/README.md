# The helper

Chrome keeps profiles apart. The helper is a small program on your computer that connects them. Through it, Layby in one profile can see your other profiles, share one set of rules with them, and open an address in one of them, even when it's closed.

Chrome starts one helper for each profile and talks to it over standard input and output. The messages are defined in [messages.ts](../shared/src/protocol/messages.ts).

## Install, update and remove

In a terminal, run this command to install or update the helper on an Apple silicon Mac, Intel Mac or x64 Linux computer.

```sh
curl -fsSL https://github.com/mayberuk/layby/releases/latest/download/install.sh | sh
```

The script checks the download and installs the helper at `~/.layby/layby-helper`. It registers the helper for Helium, Chrome, Chrome Beta and Chromium where it finds their data folders. If a registration fails, the earlier registrations are restored. Your saved profiles and rules stay in those folders.

Load the Layby extension from its separate zip in each profile. Unzip it, open `chrome://extensions`, turn on Developer mode, then choose **Load unpacked** and select the extracted folder.

A successful update closes the browser's running helpers. Helpers from this release send a replacement notice so Layby can reconnect within seconds. Version 1 helpers close their connection.

The check command shows each browser's registration, program path, version when known, and which profiles are connected. It gives a way to fix each problem it finds.

```sh
~/.layby/layby-helper check
```

To remove the browser registrations, run `~/.layby/layby-helper uninstall`. The saved profiles and the helper's copy of the rules stay in the browser folder's `Layby` folder.

### Build from the checkout

With [Vite+](https://viteplus.dev/guide/) installed, run `vp install && vp run helper:install` in the Layby folder. Load `extension/.output/chrome-mv3` as the unpacked extension. On a Mac, press Cmd+Shift+. in the file picker to show the hidden `.output` folder.

To install for one browser data folder or a different extension ID, run `./helper/dist/layby-helper install --browser-folder <folder> --extension <id>`. To remove the registrations from the checkout, run `./helper/dist/layby-helper uninstall`.

## How the helpers find each other

```mermaid
flowchart LR
  A[Layby in Acme] <-->|standard input and output| HA[Helper for Acme]
  B[Layby in Freelance] <-->|standard input and output| HB[Helper for Freelance]
  HA <-->|socket file in Layby/v1/live| HB
```

Each helper makes its own socket file in one folder, and connects to every other socket file there. It deletes one that refuses the connection, because its helper has gone.

No helper is in charge, so nothing has to take over when one stops. Only profiles of the same browser are connected.

## The files in `src`

| File | What it does |
| --- | --- |
| `main.ts` | Reads the command line: `install`, `uninstall` or `connect` (which Chrome runs) |
| `connect.ts` | Runs one profile's helper, passing messages between Layby and the other helpers |
| `frames.ts` | Reads and writes messages, each with its length in front |
| `peers.ts` | Makes the socket file and talks to the other helpers |
| `peer-messages.ts` | Checks the shape of what another helper sends |
| `profile-folder.ts` | Finds which folder in the browser's data folder is this profile's |
| `profile-name.ts` | Reads the name Chrome has for a profile |
| `records.ts` | Saves the known profiles and the newest shared rules |
| `browser.ts` | Checks an address, and starts the browser with it |
| `requests.ts` | Gives each request to open an address one answer, with time limits |
| `install.ts` | Writes and removes the files that tell Chrome about the helper |
| `testing/peer.ts` | Runs one end of the helper-to-helper connection for tests |
| `testing/pretend-browser.ts` | Stands in for Chrome in tests |
| `testing/programs.ts` | Builds the programs for tests and talks to them as Chrome would |

Each `*.test.ts` file tests the file it's named after.

## What is written where

Everything is written inside the browser's own data folder:

| Browser | Linux | macOS |
| --- | --- | --- |
| Chrome | `~/.config/google-chrome` | `~/Library/Application Support/Google/Chrome` |
| Chrome Beta | `~/.config/google-chrome-beta` | `~/Library/Application Support/Google/Chrome Beta` |
| Chromium | `~/.config/chromium` | `~/Library/Application Support/Chromium` |
| Helium | `~/.config/net.imput.helium` | `~/Library/Application Support/net.imput.helium` |

On Linux, `$XDG_CONFIG_HOME` replaces `~/.config` when it's set. Helium uses `$HELIUM_CONFIG_HOME` first.

| File in that folder | What it is |
| --- | --- |
| `NativeMessagingHosts/layby.helper.json` | Tells Chrome where the start script is, and which one extension may use it |
| `Layby/start` | The script Chrome runs to start the installed helper with the browser folder and extension origin |
| `Layby/v1/live/*.sock` | One for each connected profile. Made while running |
| `Layby/v1/profiles/<id>.json` | A profile's `{ id, name, folder }`. Made while running |
| `Layby/v1/shared-*.json` | The newest shared rules. Made while running |

## What it reads from Chrome's folder

The helper needs to know which profile folder it's serving, so it can open that profile later. Chrome doesn't say.

Layby saves a random one-time mark in its own storage and sends the mark to the helper. The helper searches `<profile folder>/Local Extension Settings/<id>/*.log` first in the browser's install folder, then in the other browser folders it knows. It puts shared rules, profile records and live connections in the browser folder that holds the mark and uses that folder to reopen closed profiles.

It uses nothing else in those files, and never writes to them. It also checks which profile folders still exist, so a deleted profile leaves the list.

To name the profile, the helper reads only `profile.info_cache.<folder>.name` from the browser's `Local State` file. The helper gives the mark and name about a second to appear. If the name still can't be read, the profile keeps its saved name, or uses "Unnamed profile" on its first connection. A profile renamed in the browser shows its new name the next time it connects.

Run `./helper/dist/layby-helper check` to see unresolved profile folders or names. Add `--browser-folder <folder>` to check a custom folder.

## What keeps it private

- **One extension.** Chrome refuses every other one. The helper checks too, and stops if the extension isn't the one in the install file.
- **Files only you can read.** This covers everything in the tables above.
- **Only `http` and `https`.** It refuses to open any other kind of address.
- **No network connection of any kind.** Helpers talk through socket files on your computer.

## How a request ends

Layby asks the helper to open an address in another profile. It gets one answer, unless the connection ends first.

| Answer | Meaning |
| --- | --- |
| `done` | The other profile has the tab in front of it |
| `refused` | The address isn't `http` or `https`, or Layby in the other profile said no |
| `no-such-profile` | The profile isn't known, is the one asking, or its folder is gone |
| `cannot-start` | The browser couldn't be started for it |
| `no-answer` | Nothing came within 10 seconds from an open profile or 60 from a closed one, or an open one went away first |

**A tab is never lost,** because Layby may close the old tab only after `done`. Anything else leaves it open. The page may then be open in both profiles, which is the safe way to be wrong.

A closed profile is opened by starting the browser with the address. When it connects, the helper tells it to expect that address, so Layby doesn't treat it as a new link from another app. This still happens for up to 5 minutes, even after `no-answer`, as long as the profile that asked stays open.

## See its messages

The helper writes messages to standard error, which goes to the browser. Quit the browser completely, then start it from a terminal, for example with `google-chrome` or `chromium`. The messages appear there. They never include an address, a title or a rule.

## Go back to the ordinary Bun build

The program is built with `bun compile --trim`, which makes it much smaller. Bun calls this experimental. If it causes trouble, change the `build` line in [package.json](package.json) from `bun compile --trim` to `bun build --compile`, then run `vp run helper` again.

## What was tried and what wasn't

- **Linux:** tried with Chromium 161.
- **macOS:** Runs on GitHub's Mac runner for every pull request. On 28 December 2026, with macOS 26.7.3 and Chromium 161.0.8219.4, the labels were:

  | Page opened by | Labels |
  | --- | --- |
  | Another app, browser open | `start_page`, no qualifiers |
  | Another app, browser closed | `start_page`, no qualifiers |
  | A click in a page | `link`, no qualifiers |
  | A tab the extension opened | `link`, no qualifiers |

- **Not tried:**
  - Google's own Chrome
  - Flatpak or Snap versions of a browser
  - a home folder on a network drive
