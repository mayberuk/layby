# Decisions

What was chosen, why, and what was turned down. The product design was worked out with the owner through prototypes on 27 December 2026.

**Who decided** matters. "Owner" means the owner settled it. "Suggested" means the owner hasn't confirmed it. An empty "Turned down" means no real alternative was weighed up.

## Product

| Decision | Why | Turned down | By |
| --- | --- | --- | --- |
| The popup sorts tabs by when they'll close | It answers "what's about to go?" at a glance | Two other prototypes: by group, and one keyboard-driven list | Owner |
| Snooze by typing or with a week grid | Typing is quick, and the grid shows what's possible | Only one of the two, as in the first prototypes | Owner |
| Rules read as sentences, on their own page | People can check what a rule does without learning a syntax. Regular expressions are there for those who want them | | Owner |
| The higher rule wins, one action at a time | One rule can set the group and another the time limit | | Suggested |
| Tabs no rule covers go dormant, then close | They're out of the way before they're gone | | Owner |
| Pinning and tab order are part of rules | The owner wants some sites, such as a calendar, always pinned | | Owner |
| Links from other apps open in a chosen profile | Links from chat kept opening in the wrong one, which was the original complaint | | Owner |
| "Wrong profile?" and "already open" show in a small card inside the page | In tests, the toolbar popup took the keyboard and closed at the first click. The card did neither | The toolbar popup | Owner |
| Page access is optional and requires a button press | The card and the typed text check need it, and the browser's warning is alarming, so nobody sees it at install | Asking at install | Suggested |
| **Check for typed text** opens an inline explanation with **Continue** and **Cancel** | The popup explains the all-websites request before Chrome shows its warning | Asking Chrome on the first press | Suggested |
| A separate helper app connects profiles | Chrome keeps profiles apart, and there's no other way across | | Owner accepted |
| Duplicates must match the whole address | What follows `?` often makes it a different page | | Suggested |
| Half-typed text isn't saved in version 1 | It would mean reading what people type on every site | Saving it everywhere, as an earlier prototype did | Owner |
| Time runs through nights and weekends, and overdue tabs get 2 hours after Chrome starts or the computer wakes | Otherwise Monday would begin with tabs closing before anyone had looked at them | 15 minutes, and counting only the time Chrome is open | Owner |
| Layby is designed for technical people with several profiles | They have the problem, and a terminal command to install the helper is fine for them | Anyone with too many tabs, or only the owner | Owner |
| Nothing closes in the first week, for every new person | They can fix their rules before anything goes | Only while Layby is being built | Owner |
| The accessibility standard is WCAG 2.2 AA | A named standard can be checked | Only the design guide's own list | Owner |
| Tabs playing sound don't close | Closing one would interrupt someone | | Owner |
| Tabs you close yourself are listed too, and the latest 10,000 are kept | One place to look for any closed tab, and search stays quick | | Owner |
| Rules never move tabs between windows, and a tab moved by hand stays put until it closes | People arrange windows on purpose | | Owner |
| Rules are shared between profiles. Tabs aren't | Profiles are kept apart for a reason | | Owner |
| macOS and Linux come first | | | Owner |
| Layby explains Chrome's warning before Chrome shows it, and link handling works without the card | The warning mentions every website, which sounds far worse than what Layby does | | Owner |
| First run is one page, with suggested rules already ticked | It's short, and nothing changes until the button is pressed | | Owner |
| Clearing closed tabs can be undone, and doesn't ask first | It matches the rest of Layby | "Are you sure?" | Owner |
| Layby never takes a tab out of your group | What people arrange by hand has to stay | Cleaning up left-over groups | Suggested |
| A tab with typed text is never closed without asking | Text typed in a closed page can't be got back | Closing quietly and losing the text, as before | Owner |
| An overdue page with no typed text is unloaded and then closed | It can't ask "Leave site?", so Layby never interrupts | Letting Chrome ask, going back to the earlier tab once it asks, or first moving the tab to a small window of its own | Suggested |
| Can't tell counts as typed text | A tab left open is a small cost, and a lost draft can't be got back | Treating a page Layby can't read as empty | Suggested |
| Any non-empty text field counts as typed | Some sites keep the starting value equal to what was typed | Comparing each field with its starting value | Suggested |
| CodeMirror, EditContext and editors with tiny or transparent text boxes count as typed text | An editor can hold a draft outside the text box it uses for input | Checking only ordinary, non-empty text boxes | Suggested |
| One question covers all waiting tabs, in the popup | Several overdue tabs are answered at once | | Suggested |
| Turning link handling off keeps website access | The typed text check uses it too | Giving it back | Suggested |
| Only a link from another app goes to an open tab. Duplicates you browsed to are left alone | | Closing the less used copy after an hour, which isn't built | Suggested |
| A link question follows an in-place address change and ends when a new page opens | The question belongs to the page that prompted it, even if that page changes its address | Clearing it on every address change, or keeping it after the page leaves | Suggested |
| First run has no box to name the profile | The helper gives every profile Chrome's own name, and would overwrite a typed one | The name box in the mock | Suggested |
| First run opens by itself only on a new install, and **Suggest rules** opens it later | | | Suggested |

**Known risk, accepted by the owner:** a browser managed by a company may block the helper. Everything except sharing rules, links and moving between profiles works without it.

**Turned down as features:** a Slack integration, a morning window, a "production is red" warning, ticket bundles and a weekly summary. Layby manages your tabs, not your day.

**Maybe later:** an interrupt key, tabs opened by AI agents, unloading dormant tabs, and saving text on chosen sites.

**Similar extensions:** [Tuck](https://tuckyourtabs.com/) snoozes tabs and closes idle ones, and [Ebb](https://extpose.com/ext/662850/en-US) puts unused tabs in a searchable library. Neither listing mentions sending links to the right profile or rules that group tabs, so those are what set Layby apart.

## Identity

| Decision | Why | Turned down | By |
| --- | --- | --- | --- |
| Named **Layby** | A place at the side of the road to stop for a while | Rideau, a theatre-curtain theme that was too busy | Owner |
| Lime `#E4F222` with near-black | Picked after seeing six colours in the real interface | Marigold, the earlier choice | Owner |
| Side-track logo, mirrored | It also looks like a tab | The same mark facing the other way | Owner |
| Hanken Grotesk and Lucide | Clear at small sizes, and free to bundle | | Suggested |

## Tools

| Decision | Why | Turned down | By |
| --- | --- | --- | --- |
| **Vite+** for building, linting, formatting, types and unit tests | One command and one config file, and the owner likes the Oxc tools it's built on | Bun's bundler and test runner | Owner |
| **Bun** for packages and the helper | Fast, and the helper can share the extension's rule code | Go for the helper, which is still the fallback | Owner |
| **WXT** as the extension framework | Every part has a set place, and it writes the manifest. The owner's earlier extensions had become a mess | Extension.js, which worked but leaves the layout to you | Suggested |
| Folder rules checked by the linter | Structure lasts only if something enforces it | | Suggested |
| Most tests run against a small pretend Chrome, and the same checks run against the real one | Timers, drags and a stopped background are slow to cause for real. The shared checks catch the pretend one drifting | Testing everything in a real browser, or mocking Chrome separately in each test | Suggested |
| Version 1 lands in three stages, with the helper built beside the second | Each stage is useful alone, and finding tabs arrives before closing them | One landing at the end | Suggested |
| The linter refuses network calls such as `fetch` | Layby promises that nothing leaves the computer | | Suggested |
| **React** with React Compiler | It removes most hand-written performance code. It built and ran in the trial | | Owner |
| **Base UI** with CSS Modules | It handles the hard parts of dropdowns and focus, and has no look of its own to fight | Writing every control ourselves | Suggested |
| A small store for the popup | It can read saved tabs and refresh the view when the records change | TanStack Query, which is built for fetching from servers | Suggested |
| **Valibot** for stored data and messages | It checks data that the helper or an older version wrote | | Suggested |
| **One IndexedDB record per tab** with a state of open, closed or snoozed | One stable key follows the tab. A state change keeps it in one list, and a database change and its undo can share a transaction | Separate lists for each state | Suggested |
| Compare saved tabs with Chrome after tab events and on startup | One comparison handles usual changes, missed events and restarts. An empty or failed query leaves the records alone | Update each record from the event alone. Quit events are incomplete | Suggested |
| Save Layby's own last-used time | The elapsed time survives a restart | Use Chrome's `lastAccessed`, even for a tab with no record. It can be days old for a tab that has just come back. See [what Chrome allows](SPEC.md#what-chrome-allows) | Suggested |
| A tab that comes back, or has no record, counts as used now | Closing too late costs little, and closing too soon loses trust. A tab may stay open one limit longer than it needs to, also after "Restore pages?" | Work out its age from old times. Two attempts closed tabs that had just come back | Suggested |
| Use Chrome's own icon store | The popup gets an icon locally, including a default for unknown pages | Load each site's icon over the network | Suggested |
| Our own search, snooze parsing and dragging | Small, and already working in the prototype | dnd-kit for dragging, which was tried | Suggested |
| **Playwright** with Chromium | It can load an extension | | Suggested |
| Releases carry the extension zip under its versioned name and as `layby-chrome.zip` | The README's download link names the fixed one, so it keeps working after the next release | A link to the releases page, where people have to pick a file | Suggested |

## How it works

| Decision | Why | Turned down | By |
| --- | --- | --- | --- |
| Each feature is one round that runs after the comparison and changes only what differs. They're listed in `features/index.ts` | A stopped background, a missed event or a refused drag is put right by the next run | Reacting to each event with its own code, which needs more code to repair half-done work | Suggested |
| Each profile keeps its own copy of the shared rules, and the later change wins as a whole | Every profile works with the helper stopped. The price is that two profiles edited while apart keep only the later set | | Suggested |
| A profile that gets a copy without one of the later choices keeps its own and sends the result on as a new change | Version 1 drops them when it saves, and profiles could end up disagreeing for good | Having the helper merge copies as well, which could still lose a choice | Suggested |
| A profile's first meeting with the shared rules keeps both sets | Rules made before sharing aren't lost | Keeping only the later set | Suggested |
| Profiles are listed under Chrome's own names, which the helper reads | Nothing to type, and no new permission | Asking the person to type a name | Suggested |
| One command installs the helper, with no id to copy | The manifest's `key` gives Layby the same id on every computer | Copying the id from `chrome://extensions` | Suggested |
| Pages send edits as small instructions, not whole settings | The popup and the Rules page can both be open, and neither may overwrite the other | Sending a full copy of the settings | Suggested |
| Layby saves that it's about to move a tab, then moves it | Chrome sends the same events for Layby's moves and the person's | Comparing places instead of listening | Suggested |
| Layby records which group it put a tab in | A group's name alone can't say who put the tab there | Guessing from the group | Suggested |
| Our own matcher for regular expressions | A bad pattern can take the built-in one seconds. Ours grows only with the length of the text | The built-in engine, or refusing nested repeats. V8's safe engine isn't available | Suggested |
| A link's tab closes only after the other profile confirms it has the page | A link that opens twice is a nuisance, and a lost one can't be forgiven | Closing it as soon as it's sent | Suggested |
| Layby saves that it has decided about a link, then sends it | If Chrome stops Layby between the two, the link stays where it landed instead of being sent twice | Sending first | Suggested |
| Link rules are tried on the page a link led to, then on the clicked address | A short link's own address says little about where it belongs, but someone may have a rule for it | Only one of the two | Suggested |
| A link waits up to 5 seconds for the helper, then stays | Moving a page someone has started reading is worse than leaving it in the wrong profile | Moving it whenever the helper answers | Suggested |
| Link rules can't look at the page's title | A link is decided when its page starts, before it has a title | Waiting up to 10 seconds for the title | Suggested |
| The other profile opens the address that was clicked | The page it led to may be this profile's sign-in page | Opening the page it led to | Suggested |
| Sleep is noticed by a check that runs late | Sleep, a closed Chrome and a stall all get the same 2 hours | A regular wake-up | Suggested |

### What the trial builds showed

Throwaway code, run on Linux in Chromium 161.

| Tried | Result |
| --- | --- |
| Live tab list, styled dropdown, React Compiler, Valibot | All worked, with no console errors |
| Messages to and from a Bun helper | 4 to 10 ms, using about 17 MB of memory |
| Size of the helper file | 40 MB with Bun's experimental `--trim`, which must be built on each system. 161 MB with the standard build |
| Extension opening its own toolbar popup | It took the keyboard, and closed when the page was clicked |
| Card inside the page | Typing stayed in the page, and the card survived clicks |

**Not tried:** macOS, Windows, asking for page access while running, and the helper with more than one real profile.

### What the restart experiment showed

A throwaway extension ran in clean profiles in Chromium 161.0.8219.4 on Linux on 27 December 2026.

| Tried | What Chrome did |
| --- | --- |
| Close the last window | Removal events arrived, but a tab query was already empty |
| Quit normally or kill the browser process | A normal quit gave incomplete removal events and tab calls failed during shutdown. Killing the process gave no events. Saved rows survived both counted forced-quit runs |
| Restart with session restore | Tabs were back on the first query with new IDs. Groups and pins stayed. [Last-used times](SPEC.md#what-chrome-allows) could change |
| Restart without session restore | Pinned tabs still came back after a normal quit. None came back after a forced quit |

The trial didn't cover macOS, a real tab drag or Chrome's "Restore pages?" prompt.

### What the link experiment showed

Throwaway code, run on Linux in Chromium 161. It logged `transitionType` from Chrome's `webNavigation.onCommitted` event, which says how each page load began.

| How the page was opened | Label |
| --- | --- |
| Link from another app: Chrome in front, behind, minimised or closed | `start_page` |
| The same, with a redirect, two links at once, or an address already open | `start_page` |
| Link sent to a named profile from the command line | `start_page` |
| Start page set in Chrome's settings, when Chrome starts | `start_page` |
| Back to a page that came from another app | `start_page`, with `forward_back` |
| Address bar, in the same tab or a new one | `typed` |
| Bookmark, or the Home key | `auto_bookmark` |
| Link in a page, including "Open in new tab" | `link` |
| Tab opened by another extension | `link` |
| Restored session, reopened tab, duplicate, reload, or return to an unloaded tab | `reload` |

- **`openerTabId` doesn't help.** Chrome sets it on links from other apps too, pointing at the tab that was in front.
- **History doesn't help.** It records the first visit from another app as `typed`.
- **Tests must install the extension properly.** Loaded with `--load-extension`, it started too late to see the link that opened Chrome. Installed with "Load unpacked", it saw all five.

### What the closing and moving experiment showed

Throwaway extensions ran in throwaway profiles in Chromium 161.0.8219.4 on Linux on 28 December 2026. The drag and "Leave site?" trials used a real window on a virtual screen with a real pointer and keyboard. The "Leave site?" trials had no debugging connection.

| Tried | What Chrome did |
| --- | --- |
| Look for a sign of typed text in `chrome.tabs` | There was none in any field |
| `tabs.discard` on a page with typed text, with or without its own "Leave site?" guard | Unloaded it at once, with no question. The text was gone. The tab got a new id in one setup and kept it in another |
| `tabs.discard` without an id, with only one tab marked `autoDiscardable` | Ignored the mark, and unloaded pages with typed text too |
| `tabs.remove` on a guarded page | Switched to it within 10 ms. "Leave site?" covered the window, with **Leave** selected |
| The same, then going straight back to the earlier tab | The tab came back within 5 ms, but the question stayed |
| A second `tabs.remove` while the question showed | Closed the tab without an answer |
| Sending the guarded page to another address | Switched to it and asked |
| Moving it to a small window of its own first | The new window took the focus, and asked |
| `tabs.discard`, then `tabs.remove` | Closed in 3 ms. No switch, no question |
| Layby's own move, group, ungroup, pin, unpin and group move | Every event arrived before the call finished |
| Move a tab after stopping the background code | The event started it again, with empty memory |
| Drag one tab with the pointer | `tabs.onMoved` during the drag. Leaving a group also gave `onUpdated` with `groupId: -1` |
| Drag a group by its name | The group closed during the drag and opened after it. Each step sent `tabs.onMoved`, then `tabGroups.onMoved` |
| Move, pin, group or open a tab during a drag | All refused |
| Put a tab in a closed group | The group stayed closed |
| Open a group to look, then close it | Only `tabGroups.onUpdated`. No tab became active |
| Go to a tab inside a closed group | The group opened, then `onActivated` |
| Close a group that holds the active tab | It closed, and the tab stayed active |
| Ctrl-click a link in a grouped tab | The new tab had `openerTabId` and was already in the group |
| The new-tab button | Had `openerTabId`, but no group |
| `^(a+)+$` on 28 letters with the built-in engine, in Node 22 | 5.6 seconds |
| A trial of our own matcher | The same pattern on 5,000 letters took 4 ms. It agreed with the built-in engine in all 1,527 comparisons, apart from look-ahead and `\1`, which it refuses. 10,000 addresses took 120 to 180 ms |

**Not tried:** a real sleep and wake, macOS, Windows, which pages refuse to be unloaded, and pressing a tab in an open Dormant group with the pointer. There was no window manager, so what happens to window focus wasn't settled.
