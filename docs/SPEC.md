# Layby: product spec

<img src="logo.svg" alt="Layby logo" width="64">

This draft covers version 1, approved for building on 27 December 2026. The mocks are a clickable prototype with made-up tabs. [What works now](../HANDOFF.md#what-works-now)

**Try it first:** [open the full prototype](mocks/index.html). It has three screens (Tabs, Links, Rules), a dark mode switch, and a demo clock for skipping ahead. GitHub shows these pages as code, so clone the repo and open them in a browser.

## Summary

Layby is a Chrome extension that looks after your tabs so you don't have to.

People keep tabs open because each one is a to-do, a reminder, or something they're afraid to lose. Layby remembers those things, so closing a tab costs nothing:

- **Tabs you stop using close by themselves**, and every one of them can be found again. **(new)** This needs [access to your websites](#typed-text). Without it, they wait for your answer.
- **Snoozed tabs** leave now and come back when you need them.
- **Rules** sort tabs into groups, pin them, order them, and decide how long they last.
- **Dormant tabs** that no rule covers wait in one collapsed group.
- **Links from other apps** open in the right Chrome profile.

It should feel calm. Layby lives behind one toolbar icon. The only thing it ever shows on a page is a small card about a link you just opened, and only if you turn link handling on.

**Who it's for:** someone with more than one Chrome profile, dozens of tabs, and links arriving all day from chat and email.

### What's in version 1

| Feature | What it does | Mock |
| --- | --- | --- |
| [Popup](#1-the-popup) | Lists tabs by when they'll close | [Tabs](mocks/index.html) |
| [Automatic closing](#2-automatic-closing) | Closes tabs you've stopped using | [After a night away](mocks/back.html) |
| [Finding closed tabs](#3-finding-closed-tabs) | Searches open, snoozed and closed tabs | [Search](mocks/search.html), [closed list](mocks/closed.html) |
| [Snooze](#4-snooze) | Sends a tab away until a time you pick | [Snooze](mocks/snooze.html) |
| [Rules](#5-rules) | Groups, pins, places and closes tabs | [Rules](mocks/rules.html), [editor](mocks/rule-editor.html) |
| [Pinning and order](#6-pinning-and-tab-order) | Keeps tabs and groups where you want them | [Pinned](mocks/pinned.html) |
| [Dormant tabs](#7-dormant-tabs) | Tucks away unused tabs with no rule | [Dormant](mocks/dormant.html) |
| [Links from other apps](#8-links-from-other-apps) | Opens each link in the right profile | [Wrong profile?](mocks/link-wrong-profile.html) |
| [No duplicates](#9-no-duplicates) | Goes to the tab you already have | [Already open](mocks/link-already-open.html) |
| [First run](#10-first-run) | Suggests rules | [First run](mocks/first-run.html) |
| [Shared rules](#sharing-between-profiles) | Keeps the rules the same in every profile | Not drawn |

**Left out of version 2:** ["Close these sooner?"](#suggestions) and snoozing until a pipeline finishes. The rest of the table is built.

## How to read this spec

- Behaviour comes from the prototype unless it's marked **(new)**. Those are details the prototype didn't settle. The answer here is a suggestion the owner hasn't confirmed, so change any of them freely.
- Where version 1 should differ from what the mocks show, [Differences from the mocks](#differences-from-the-mocks) says so.
- A **profile** is a Chrome profile: its own window, sign-ins and extensions. Layby makes no assumption about how many you have or what they're called. The mocks use Acme, Freelance and Home.

---

## 1. The popup

![The Layby popup, listing tabs by when they close](mocks/tabs.png)

[Open this mock](mocks/index.html) · [Dark mode](mocks/dark.html) · [Move to another profile](mocks/move.html)

Clicking the toolbar icon opens the popup. From top to bottom, it shows the following.

1. **Search**, for any tab, open or closed. **(new)** The gear beside it opens Settings.
2. **The current tab**, under its [question about a link](#8-links-from-other-apps) if it has one. It shows the tab's group, how long it can stay unused, and a link to **Edit rule** or **Make a rule**.
3. **Buttons:**
   - **Snooze** sends it away until later.
   - **Keep** never closes it or makes it dormant. **(new)** Rules can still group or pin it. A pinned tab doesn't need Keep, so the button is off.
   - **Pin** pins it to the start of the tab bar.
   - **Move** closes it here and opens it in another profile. [Moving a tab](#moving-a-tab)
4. **(new)** **Ready to close**, when tabs are [waiting for your answer](#typed-text).
5. **Your other tabs**, soonest to close first, under these headings. Empty ones are hidden.
   - **Just back:** snoozed tabs that have returned. **(new)** A tab stays here until you open it or close it.
   - **Coming back:** tabs that are still snoozed. **(new)** Clicking one opens it now.
   - **Closes today**, **Closes tomorrow** and **Later**.
6. **(new)** **Would have closed**, with a count, in the [first week](#2-automatic-closing) only.
7. **Closed tabs**, with a count.

Each row shows the time left, or "Pinned", "Kept" or "No limit". Times under 10 hours are bolder. **(new)** Just back rows say "Snoozed until now", Coming back rows give the time, such as "Fri 2 pm", and a dormant tab says "Dormant" under its title. Clicking a row goes to that tab.

With both closing switches off, the current tab says "Stays open" and the other tabs have no countdowns. After Just back and Coming back, the remaining rows appear under **Open tabs**. When only duplicate closing is on, its countdowns and first-week entries still appear.

Pinning, unpinning, snoozing and moving show a short message with **Undo**. If Layby can't read the tabs, the popup offers **Try again**. [Finding closed tabs and Undo](#3-finding-closed-tabs)

### Moving a tab

[Open this mock](mocks/move.html)

**Move** lists your other profiles. Press one. It works whether link handling is on or off, and needs no website access.

- **(new)** The other profile opens the page behind its current tab, or counts a tab it already has at that address as used now and leaves it where it is. A profile with no window is started.
- The tab closes here only once the other profile says the page is open there. Closed tabs then says "Moved to" and that profile's name.
- **(new)** **Undo** opens it here again. The other profile keeps its copy.
- **(new)** Only web pages (`http` and `https`) move. Your last open tab stays.
- **(new)** Without the helper, Move says so, and its button opens Settings at Profiles, which has the helper's install command. With no other profile, it says "No other profile has Layby yet".

In the popup, the arrow keys move through the list, Enter opens the first search result, and Escape goes back. **(new)** Alt+L opens the popup, and Alt+S opens it on the snooze view.

**Done when**
- Opening the popup shows every open tab in this profile once, in the right section.
- Each button works from the keyboard as well as the mouse.
- Undo puts the tab back in its earlier place and state.

## 2. Automatic closing

![The next morning: one tab is back and three have closed](mocks/back.png)

[Open this mock](mocks/back.html)

A tab closes when it hasn't been used for its time limit. "Used" means you were looking at it, or **(new)** it was playing sound.

- **(new)** A tab that comes back while Chrome is running counts as used at that moment, however soon. So does one Layby has no record of, such as every tab open when it's installed.
- **(new)** After a normal restart, tabs keep their times. So does a tab closed up to 2 minutes before Layby first looks. Tabs brought back later, such as by "Restore pages?" after a crash, start again.
- **(new)** A tab that is in front or playing when it closes, or when Chrome quits, was in use until then. That holds even if another tab is in front after the restart.
- The limit comes from the highest matching rule that sets one. Otherwise it's the "Any other tab" limit, which starts at **3 days**.
- The choices are 20 minutes, 2 hours, 12 hours, 1 day, 3 days and 2 weeks. "Any other tab" can also be **never**.
- **Nothing closes in the first week** after Layby is installed. It shows what it would have closed, so people can fix their rules first. **(new)** **Start closing now**, on Settings' Closing pane, ends that week early in that profile.
  - **(new)** The **Would have closed** list says when closing starts and why each tab is on it, including "Same address as another tab" for an overdue duplicate. Clicking a row goes to the tab. When the week ends, everything overdue closes at that moment, except tabs that may hold [typed text](#typed-text), which wait for an answer. A start a week off falls on today's weekday, so it comes with its date: "Tuesday, Jan 5, 2:10 pm".
- **(new)** Closing unused tabs can be switched off on that pane, the same in every profile. Usual time limits stop applying, dormant tabs wake, and the two times are hidden but kept. **Close duplicates** has a switch of its own.
- Pinned and kept tabs never close. **(new)** Nor do Layby's own pages, such as Settings, which also never go dormant.
- **(new)** Nor does the tab in front of each window, even when that window is behind another. So your last open tab never closes.
- **(new)** A tab playing sound stays, and its time starts when the sound stops.
- **(new)** After any change to rules, limits or group order, nothing closes for **15 minutes**.
- Time counts by the clock, including nights and weekends. After Chrome starts or the computer wakes, overdue tabs get **2 hours**, so you never return to tabs vanishing at once.
- **(new)** Layby saves when its next check is due. A check more than 2 minutes late means the computer slept, Chrome was closed or something stalled, and each gets the 2 hours. An update of Layby counts as a restart.
- **A tab with typed text never closes without asking.** [Typed text](#typed-text)
- **(new)** An overdue page with no typed text is unloaded and then closed, so Chrome doesn't ask "Leave site?". A page Chrome won't unload stays open, and Layby tries again an hour later.
- **(new)** Automatic closing shows no message. The tabs are in Closed tabs with their reasons.

**Done when**
- A tab past its limit, with no typed text, closes within a minute and appears in Closed tabs with the reason.
- A tab with typed text, or one Layby can't check, never closes without your answer.
- Restarting Chrome doesn't reset how long a tab has been unused.
- No tab closes or goes dormant sooner than its limit after it last came back, was in front or played sound.
- No tab closes in the first seven days.
- No tab closes in the first 2 hours after Chrome starts or the computer wakes, unless it became overdue during that time.
- No pinned, kept, front or playing tab is ever closed.

### Typed text

Before closing an overdue tab, Layby looks in the page for typed text. It only looks for whether there is any, and doesn't save or send it.

- **(new)** Typed text means anything in a text, search, email, phone, address, password or number field, in a larger text box, or in a rich text editor. Frames and shadow roots count. So does text the site filled in, because some sites make what you typed look like the starting value.
- **(new)** **Can't tell counts as typed.** That covers no website access, a page Chrome has unloaded, a page that isn't `http` or `https`, a frame Layby can't look into, a failed check and no answer within 3 seconds.
- **(new)** Some editors keep their drafts outside ordinary text boxes. Layby treats CodeMirror, an editor using EditContext, or a tiny or transparent text box that the page lays out as having typed text. An empty text box hidden from the page layout is ignored.
- **(new)** If a tab comes to the front before the check looks at its page, it can't close on that check.
- So without website access, nothing closes by itself.
- **(new)** **One question covers all waiting tabs.** The popup lists them under **Ready to close**, each marked "Typed text" or "Can't check", with **Close all** and **Keep all**. The toolbar icon shows how many are waiting.
- **(new)** The popup says “Closing loses typed text” beside **Close all**, also when every tab is "Can't check", because Layby can't tell what those hold. **Close all** can be undone, which reopens the pages without the typed text. **Keep all** counts them as used now.
- **(new)** The popup waits for **Close all** to finish. If only some of the tabs close, **Undo** brings back the ones Layby closed.
- **(new)** When a tab says "Can't check", one line says why. Without website access, it says nothing in the list closes by itself. With access, it says Layby couldn't look into the page.
- **(new)** Using a waiting tab, or taking it to another page, takes it off the list.
- **(new)** Without website access, **Check for typed text** in the popup opens a panel in **Ready to close** that says “Chrome will ask to ‘Read and change all your data on all websites’”, that this is optional, and that Layby looks for typed text and then closes the tabs that have none. **Continue** asks Chrome and **Cancel** closes the panel. When access changes, Layby checks the waiting tabs again.
- **Known limits:** a page that draws its text on a canvas may show as holding nothing, and then closes. **(new)** Ticked boxes, choices from lists, dates and chosen files aren't looked at.

## 3. Finding closed tabs

![Search results across open, dormant and closed tabs](mocks/search.png)

[Open search](mocks/search.html) · [Open the closed tabs list](mocks/closed.html) · [After clearing it](mocks/closed-cleared.html)

Closing is only safe if finding is easy.

- Search covers the title, address and group name of open, snoozed and closed tabs, in that order. Each result says Open, Dormant, Snoozed or Closed, and matches in the title and address are highlighted. **(new)** Clicking a snoozed result opens it now.
- **(new)** The helper also sends the query to other open profiles. A profile can hide its tabs from this search. The helper collects replies for a short time and keeps nothing after returning them. Choosing a match brings its tab forward in that profile.
- **(new)** When you type several words, all must match. They can appear in any order and in different fields.
- **(new)** Search also finds open tabs in your other open profiles, listed under this profile's open tabs, each saying "Open in" and the profile's name. Picking one brings that tab and its window to the front. This needs the [helper](#sharing-between-profiles). With an older helper, or none, search covers this profile only.
- **(new)** Only the tabs that match what you typed are sent, at most 20 from each profile, and nothing about them is saved. A profile can keep its tabs out of other profiles' searches.
- The Closed tabs list shows the newest first. Each row says why it closed, such as "Closed by you" or "Unused for 3 days". A link to a page that's [already open](#9-no-duplicates) says "Same address as another tab".
- **(new)** Tabs that were open when Chrome quit and didn't come back say "Open when Chrome quit".
- **(new)** Blank pages, new-tab pages and Layby's own pages stay out of the closed list.
- Clicking a closed tab opens it again, and rules apply to it.
- **(new)** The reopened page loads behind the current tab, at the end of the current window. It loads the address afresh, without restoring scroll position or back history.
- Layby keeps the latest 10,000 closed tabs, which keeps search quick.
- The cross on a row removes that tab from the list, and **Clear all** empties it. Neither asks first.
- **(new)** Reopening, removing and clearing each show a message with **Undo**. Undo stays with the message, for up to ten minutes, and goes when the popup closes or you search. It applies only to the latest action that offers it, and does nothing to a tab you have since put in a group of your own.

**Done when**
- Any tab Layby closed can be found by a word from its title or address, and reopened.
- Results appear as you type with 10,000 closed tabs stored.

## 4. Snooze

![The snooze view with "fri 2pm" typed and Friday 2 pm selected](mocks/snooze.png)

[Open this mock](mocks/snooze.html) · [A tab that has come back](mocks/back.html)

Type a time or press a square in the week grid. Both stay in step, and the button always spells out the result: "Snooze until Friday, 2:00 pm".

| You type | It means |
| --- | --- |
| `fri 2pm` | The next Friday at 2 pm (a week from now, if today is Friday) |
| `tomorrow` | Tomorrow at 9 am |
| `tonight` | Today at 8 pm |
| `in 3 hours` | Three hours from now. Minutes and days work too |
| `5:10pm` | Today, or tomorrow if that time has passed |
| `fri 2` | Friday at 2 pm. Hours before 7 with no am or pm mean the afternoon |

- The grid covers seven days at 9 am, 2 pm and 6 pm. It starts on tomorrow at 9 am. **(new)** Times already past are left blank, and once today has none left, the grid begins tomorrow.
- **(new)** Settings' Snooze pane changes those three times, and the time "tonight" means, the same in every profile. The grid, the typed words and the table above then use the new times.
- A time that can't be read does nothing and shows examples.
- When the time comes, the tab opens **in the background**, **(new)** at the end of its old window. The toolbar icon gets a small dot, which goes when you open the popup, and the tab is listed under "Just back". You stay on the tab you're using.
- **(new)** A tab you had pinned or kept comes back that way. It doesn't rejoin a group you made, and rules group it as they would a new tab.
- **(new)** If Chrome won't open the address, the tab stays snoozed and Layby tries again an hour later.
- **(new)** Snoozing asks the page to close, so a page with unsaved text shows "Leave site?". If you choose Stay, the tab stays open, and snoozing it again fails until you leave that tab.
- **(new)** Your last open tab isn't snoozed. The popup says why.
- **(new)** If Chrome was closed at that time, the tab comes back the next time it starts.
- **Not built:** **When its pipeline finishes**, which would appear only on merge request pages. See [open question 2](#open-questions).

**Done when**
- Every example in the table gives the time shown.
- A snoozed tab returns after a Chrome restart, and never takes focus.

## 5. Rules

![The Rules page of version 1, with rules written as sentences](mocks/rules.png)

[Open the Rules page](mocks/rules.html)

Rules read as sentences: *Site is **localhost** → **Claude**, closes after 12 hours*. **(new)** They're on the Rules pane of Settings, which takes the place of version 1's Rules page. The pictures linked here show that page.

Settings has six panes. Each change is saved at once, with **Undo** where it can be taken back.

| Pane | What it holds |
| --- | --- |
| Closing | The [closing](#2-automatic-closing) switches and times, the first week, and website access for [typed text](#typed-text) |
| Rules | Tab rules, whether links join a group, and tab order |
| Links | [Link handling](#8-links-from-other-apps), "Wrong profile?", link rules and where any other link opens |
| Snooze | The [snooze](#4-snooze) times |
| Profiles | How the [helper](#sharing-between-profiles) is doing, whether other profiles can find this one's tabs, and which profiles have Layby |
| Shortcuts and data | The keys Chrome has set, the version, **Clear all** for closed tabs, and saving the rules and settings to a file |

- **(new)** Addresses that opened the Rules page still work: `rules.html` alone, after adding rules, or at one rule or tab opens the Rules pane, or the Links pane for a link rule.
- **(new)** **Restore** reads a file Layby saved. It replaces the rules, groups, order, times and switches in every profile, and this profile's "Wrong profile?" and findable choices. Which profiles are connected stays as it was. **Undo** puts both back. A failed restore or Undo leaves both as they were. Any other file is refused and changes nothing.
- **(new)** A restored link rule that names a profile from another computer shows "another profile" until you pick one.

### Writing a rule

![The rule editor, with conditions, actions and live matches](mocks/rule-editor.png)

[Tab rule](mocks/rule-editor.html) · [Link rule](mocks/rule-link.html) · [Start a new rule](mocks/rule-new.html)

The editor completes one sentence: **When I open** [a tab / a link from another app] **where** … **Then** …

**Conditions**, joined by "and" or "or":

| Condition | Matches |
| --- | --- |
| site is | That exact site, on any port. `example.com` doesn't include `docs.example.com` |
| address is like | The whole address, where `*` means anything |
| title contains | Any part of the title. Tab rules only |
| address matches regex | A regular expression, anywhere in the address |
| title matches regex | A regular expression, anywhere in the title. Tab rules only |

Capital letters never matter. For "address is like", the address is shown in parts, and pressing a part switches it to "anything". You can also type the pattern.

**Actions:**

| Action | Notes |
| --- | --- |
| Put it in the group | Pick from a list, or choose "New group…" |
| Pin it | Replaces the other actions, except the profile |
| Place it at the start or end | Of its group, or of the tab bar if it has none |
| Close it after | One of the time limits above |
| Never close it | Can't be combined with "Close it after" |
| Open it in the profile | Link rules only |

### How rules behave

- **(new)** What you type or choose in the editor takes effect when you press **Done**. Enter, Escape and opening another rule do the same. Matches still update as you type. Closing the page before then drops the edit.
- **The higher rule wins, one action at a time.** If one rule sets the group and a lower one sets the time limit, a tab matching both gets both. Link rules are checked before tab rules.
- **Rules apply** when a tab opens, when its address or title changes, and when you edit a rule.
- **Your own moves win.** If you move a tab by hand, rules leave it there until it closes. **(new)** That covers moving it in the tab bar, into or out of a group, or to another window, and unpinning it.
- **Matches appear as you type**, including closed tabs. If a higher rule already groups one, it says so.
- **An unfinished regular expression** matches nothing, and the editor says why.
- **(new)** Look-ahead, look-behind, `\1` and other references back, `\p{…}`, and very long or very large patterns don't work either. Layby runs patterns on its own matcher, because a bad one can stall the built-in one for seconds. It reads the first 5,000 characters of a title or address.
- **New rules** can start from an open tab. Layby suggests a pattern in which address parts containing numbers become "anything". New rules go to the top.
- **Move up, Move down and Delete** are in the editor. Delete can be undone. Rules left empty aren't saved. **(new)** Done on a rule you didn't change saves nothing, so a newer change from another profile stays.

### Groups

- **(new)** **Layby never takes tabs out of your groups.** It never ungroups. When you delete or undo a rule, or a tab's address stops matching, the tab stays grouped. A few [known gaps](../HANDOFF.md#what-wasnt-done) remain.
- **(new)** Layby moves a tab from one group to another, or pins a grouped tab, only if it recorded that it put the tab there. A link opened from one of Layby's groups counts.
- **(new)** A tab that's already in a group when Layby first sees it is yours, unless a link opened it there. A link opened from your own group stays where Chrome puts it.
- **(new)** If you rename or ungroup one of Layby's groups in the tab bar, its tabs become yours and are left alone until they close. The rule makes its group again for new tabs. Chrome sends a rename letter by letter, so copying it into the rules could merge groups halfway through a word.
- Renaming a group on the Rules pane updates every rule that uses it. **(new)** If the group in the tab bar holds a tab the new name isn't for, that tab keeps the old group, and the others move to a new one. A colour you gave the group in the tab bar stays.
- Giving a group a name that's already taken merges the two. **(new)** A group can't be called "Dormant", with or without a number.
- **Links join the group of the tab that opened them** is a switch on the Rules pane, off to begin with. It applies only when no rule sets a group. **(new)** Chrome opens a link in its opener's group either way, and Layby leaves it there. With the box on, a link from one of Layby's groups also follows a rename, and returns to the group when reopened, until a rule moves it to another group.
- **(new)** Chrome offers nine group colours. Layby keeps grey for Dormant and uses the other eight for groups, so colours will be close to the mocks but not identical. A new group takes the first colour not in use.

### Sharing between profiles

Rules, groups, tab order, time limits, snooze times, the closing switches, where any other link opens and the links checkbox are the same in every profile of one browser on one computer. Tabs, open, snoozed or closed, stay in their profile. Sharing needs the [helper](../helper/README.md), installed [with one command](../helper/README.md#install-update-and-remove). Without it, each profile keeps its own rules, and everything else works.

- **(new)** A change reaches the other open profiles at once, and their tabs follow it. A closed profile gets it when it next opens.
- **(new)** **The first meeting keeps both sets.** When a profile with rules of its own meets rules that don't include them, the set changed last goes on top, with its time limits, tab order and links checkbox. The other set's rules go below. Rules that do the same thing appear once, and groups with the same name become one. So profiles with 4 and 10 different rules each end with 14.
- **(new)** **After that, the later change wins as a whole.** Two profiles edited while apart, for example with the helper stopped, keep only the later set. The earlier change is lost. A profile still on version 1 drops the closing switches, the link destination and the snooze times when it saves. An updated profile that has them keeps them and sends them on again.
- **(new)** Rules arriving from another profile end the Undo for your last rules change, so Undo can't bring back an older set. Its button goes too.
- Another profile is listed under the name its browser has for it. If the helper can't read the name, it keeps the saved name or uses "Unnamed profile" on the first connection. A new name shows when that profile next connects.
- Chrome, Chrome Beta, Chromium and Helium each share rules and list profiles within their own browser. A profile can find and reopen a closed profile in the same browser even when both use a helper installed for a different browser.
- **Known limit:** a rule edited in another profile before a new profile has its first copy can stay in both versions. So can one edited while another profile passes its older copy on to a new one. Nothing is lost, and you can delete the double. A deleted rule can also come back when a third profile joins with newer rules of its own.

**(new)** Settings' Profiles pane says how the helper is doing:

| State | When | What the pane shows |
| --- | --- | --- |
| Connected | It answered, and can search other profiles | The helper's version, and every profile with Layby |
| Not installed | It isn't there, or doesn't allow this copy of Layby | The install command and **Try again** |
| Needs an update | It answered, but is too old to search other profiles | The versions needed and installed, the same command and **Try again** |
| Not answering | It stopped, says nothing for 5 seconds, or is newer than Layby | `~/.layby/layby-helper check` and **Try again** |

- The install and update command is `curl -fsSL https://github.com/mayberuk/layby/releases/latest/download/install.sh | sh`. If one browser registration fails, the installer restores the registrations it already changed.
- `~/.layby/layby-helper check` shows the registered program and version, which profiles are connected, and how to fix a registration or profile lookup that failed.
- A successful install closes running helpers. Helpers that support the replacement notice tell Layby to reconnect within seconds. Other drops use the normal reconnect delay.
- Each profile reloads when it detects changes to its own extension files. See [Updating](#updating).
- **Try again** reads "Looking…" for at least half a second.

A connection that worked and then dropped is also tried again after a minute.

**Done when**
- A rule changed in one profile is saved there and applied to open tabs in the others.
- Receiving the joined rules a second time changes nothing.
- With the helper missing, stopped or silent, the rest of Layby works as before.

### Suggestions

**Not built.** The **Suggest rules** button opens [first run](#10-first-run), which is something else.

When a rule's tabs keep closing and you never go back to them, a line appears under that rule: "**Close these sooner?** 118 closed last week and you reopened none."

- Accepting moves to the next shorter limit, and can be undone.
- **(new)** It appears after at least 20 closed in seven days with none reopened. "No thanks" stops it for that rule.

**Done when**
- Every condition and action does what its table says, tested with rules that overlap.
- Editing a rule updates the open tabs without a reload.
- A tab moved by hand is never moved back.

## 6. Pinning and tab order

![A tab just pinned, with the option to always pin that site](mocks/pinned.png)

[Pin a tab](mocks/pinned.html) · [A rule that pins](mocks/rule-pin.html) · [Tab order, at the bottom of version 1's Rules page](mocks/rules.html)

**Pinning**
- Pin a tab from the popup, or with a rule such as "Site is **calendar.google.com** → pinned".
- After you pin one in the popup, Layby offers **Always pin this site**, which writes the rule.
- Pinned tabs come first, sit outside groups and never close. You can unpin a tab by hand even if a rule pinned it. **(new)** Rules then leave its place alone, and its time limit still applies.
- **(new)** Deleting a rule that pins unpins the tabs it pinned. Tabs you pinned stay pinned.

**Order**
- Drag groups in the tab bar, or drag their chips on the Rules pane. The arrow keys work there too. Both places always agree.
- The order also includes "Other tabs" (tabs with no group) and "Dormant". New groups go just before "Other tabs".
- **(new)** A group you made, and a tab you moved by hand, follow whatever is on their left.
- Rules never move a tab between windows. **(new)** Each window is ordered on its own.

**Done when**
- The tab bar and the Rules pane show the same order after a change in either.
- A change made while you're dragging a tab waits until you let go, because Chrome refuses changes during a drag.

## 7. Dormant tabs

![The Dormant group opened to show two tabs](mocks/dormant.png)

[Open this mock](mocks/dormant.html)

A tab becomes dormant when you haven't used it for **12 hours** and nothing else decides what happens to it. That means no tab rule matches it, and it isn't pinned, kept or in a group. **(new)** Nor is it in front of its window, playing sound, or moved by hand.

- Dormant tabs sit in one collapsed grey group called "Dormant 2", where the number is a count.
- Clicking one wakes it. It returns to its usual place, and its 12 hours start again. **(new)** A rule that starts matching it, or setting the dormant time to "never", wakes it too.
- **(new)** Layby takes a tab out of the group only if it recorded that it put it there. A tab you drag in stays, even when you click it, keep it or a rule matches it, until you drag it out. A tab you drag out counts as moved by hand.
- **(new)** Only a group that Layby recorded making is its Dormant group. A grey group of yours with that name keeps its name, gets no tabs and loses none. When you've dragged tabs into Layby's group and the last one it put there leaves, the group is yours.
- They still close on the "Any other tab" limit.
- Both times are set on Settings' Closing pane, and the "Any other tab" rule line shows them. Either can be "never", and closing always comes later than dormant.
- **(new)** Each window has its own Dormant group. When Chrome restores the last closed window, Layby still wakes the tabs it put in that group when you click them.

**Done when**
- A tab that any tab rule matches never becomes dormant.
- Opening the group to look inside doesn't wake anything. Clicking a tab that Layby put there does.

## 8. Links from other apps

![A small card asking whether the link opened in the wrong profile](mocks/link-wrong-profile.png)

Chrome opens a link from chat or email in whichever profile you used last. Layby sends it to the right one.

| When you click a link | What happens | Mock |
| --- | --- | --- |
| A rule matches | It opens in that profile, with no card | [Link rule](mocks/rule-link.html) |
| No rule matches | It opens in the profile chosen for any other link. With none chosen, it stays in the last-used profile, which asks "Wrong profile?" | [Ask](mocks/link-wrong-profile.html) |
| This profile can't open the page | The same question, which stays until you answer | [No access](mocks/link-no-access.html) |
| It's already open | You go to that tab | [Already open](mocks/link-already-open.html) |

**How a link is sent (new)**
- Rules are tried on the page the link led to, and then on the address that was clicked.
- A link rule can't look at the page's title.
- The other profile opens the address that was clicked.
- The tab here closes only once the other profile says the page is open there. Closed tabs then says "Moved to" and that profile's name.
- The other profile goes to a tab it already has at that exact address, or opens a new one. Its window comes to the front. A profile with no window is started.
- The link stays where it landed if the helper is missing or stops, the other profile refuses or can't start, or its answer takes too long: 10 seconds from an open profile, 60 from a closed one. It also stays if its rule names this profile, or one that's gone.
- While Layby is still connecting to the helper, a link waits up to 5 seconds. Without an answer by then, it stays.
- Each link is decided about once. A rule made later doesn't move it.
- If Chrome stops Layby halfway, the link is never lost or sent twice. It can stay open here as well as in the other profile.
- In the profile where it ends up, a link rule's other actions apply too, such as its group.

**The "Wrong profile?" card**
- Each profile chooses where it's asked: on the page (unless changed), only on Layby's icon, or never. "Never" also drops a question that's waiting.
- It sits inside the page, at the top right, and doesn't take the keyboard. Typing carries on in the page.
- It stays open if you click elsewhere on the page.
- **(new)** A mouse click on it counts only once it has been clearly in view for half a second, and not while the page covers, fades, distorts or moves it. A page can then not place it unseen over a button of its own. The keyboard always works.
- **(new)** Without website access, and on pages that don't allow a card, the tab's toolbar icon is marked, and the popup shows the same question.
- **(new)** The card waits until its tab is in front. A minute after the link, only the icon is marked.
- It offers the other profiles in a dropdown, already set to where that site last went. If there's no history, it uses the first other profile.
- **(new)** It isn't asked when the helper isn't answering, when there's no other profile, when a link rule names this profile, or when Chrome has just started.
- It goes away after 8 seconds, and waits while you hover over it or use it. **(new)** Escape closes it too. Either way the question is gone. In the popup it waits for an answer.
- In the popup, while it asks "Wrong profile?", the current tab below has no **Move** button and **Snooze** isn’t lime, so the card holds the one Move. **(new)** Snooze isn’t lime under **Always** either.
- **(new)** A question follows the page if its address changes in place. **Move** and **Always** still use the address that was clicked. Opening a new page in the tab clears the question, even at the same address. A page the browser unloads and loads again is the same page, so its unanswered question stays.
- **(new)** A page counts as one you can't open by its title, such as "You need access" or "Access denied".
- After **Move**, the other profile opens the page in front and asks there whether to do this **[Always or Just this once](mocks/link-moved.html)**. "Always" writes a link rule for that exact address, which you can widen from **Edit rule**.

**Any other link** can open in the last-used profile (unless changed) or in one you choose, and every profile shares the choice.
- A link that no rule covers then goes to the chosen profile, and nothing is asked. A link whose rule names a profile that's gone isn't one of these.
- **(new)** In the chosen profile itself, "Wrong profile?" is asked only about a page it can't open.
- **(new)** A page that's already open here still comes first: you go to that tab.
- **(new)** When Chrome has just started, the link stays, because it may be a start page.
- If the chosen profile is gone, links behave as with no choice.

**How Layby knows a link came from another app (new)**
- Chrome labels the page load `start_page`. Bookmarks, typed addresses, links in pages and restored tabs get other labels.
- Going Back to such a page has the same label plus `forward_back`, so Layby ignores those.
- A start page set in Chrome's settings looks the same as a link. So when Chrome has just started, link rules still apply, but Layby doesn't ask "Wrong profile?".
- A link the helper opens by starting Chrome also looks the same. If the profile is already open, Layby opens the tab there itself. If not, the helper tells Layby to expect that address, so it isn't asked about or moved again.

This feature needs a small helper app on the computer, because Chrome keeps profiles apart. See [How it's built](#how-its-built).

**Turning it on**

![Layby explaining Chrome's warning before it appears](mocks/links-access.png)

Link handling is off until someone turns it on, on Settings' Links pane. The pane always shows the next step:

| State | What it shows | Mock |
| --- | --- | --- |
| Off | The switch, and that links open in the profile you used last | [Off](mocks/links-off.html) |
| No helper yet | One command to copy. Layby carries on by itself once the helper answers | [Install the helper](mocks/links-helper.html) |
| Ready to ask Chrome | What Chrome's warning will say, why Layby needs it, and **Turn on without the card**. Skipped if Layby has access already | [Before Chrome's warning](mocks/links-access.html) |
| On | **Ask "Wrong profile?"** (on the page, on Layby's icon, or never), then the link rules with **Any other link**. Without website access, the card choice has an **Allow** that goes to the Closing pane | [Rules](mocks/rules.html) |
| Helper not answering | Where links go for now, with **Try again**. The rules stay listed, and Settings' Profiles pane says what to run | [Not answering](mocks/links-helper-lost.html) |

- Turning it off keeps the rules.
- Each profile has its own switch. With it off, no link leaves that profile, and link rules do nothing there.
- **(new)** Turning links off keeps website access, because the [typed text check](#typed-text) uses it too.
- [One command installs or updates the helper](../helper/README.md#install-update-and-remove) on Apple silicon and Intel Macs and x64 Linux. The installer checks the download against the checksum from the same release before replacing the helper.

**Done when**
- A link with a rule ends up in the right profile, whichever profile was used last and even if the right one isn't open.
- A typed address, a bookmark, a link in a page and a reload never move to another profile.
- When the other profile doesn't confirm, the link is still open where it landed.
- A tab you opened inside Chrome never triggers the question.
- Typing in the page while the card is showing goes to the page.
- A click doesn't count while the page covers, fades or moves the card.
- Without the helper, everything else in Layby still works.
- Chrome's warning never appears before Layby's explanation, including when starting from [**Check for typed text**](#typed-text).

## 9. No duplicates

![A card saying the page was already open](mocks/link-already-open.png)

[Open this mock](mocks/link-already-open.html)

- With link handling on, a link from another app to a page that's already open in this profile takes you to that tab. A card offers **Open another copy** for when you want two.
- The whole address must match, including anything after `?`, because different values there often mean different pages. **(new)** The address clicked or the one it led to can match.
- **(new)** When only the page the link led to is already open, Closed tabs keeps the clicked address so you can reopen it.
- **(new)** A rule that names another profile comes first: the link goes there.
- When a whole address is open more than once in this profile, Layby keeps the most recently used copy and closes less recently used copies after an hour unused. The [automatic closing protections](#2-automatic-closing) apply. A copy with typed text or that Layby can't check waits in **Ready to close**.
- **Close duplicates** in Settings is on by default. Turn it off to leave duplicate closing to your usual time limits.
- A copy Layby closes this way says "Same address as another tab" in **Closed tabs**. **Undo** on that row restores its place and group and keeps it from being closed as a duplicate again.

**Done when**
- Two addresses that differ only after `?` are treated as different pages.
- "Open another copy" never leads to that copy being closed as a duplicate.

## 10. First run

![The first-run page, with a profile name and suggested rules](mocks/first-run.png)

[Open this mock](mocks/first-run.html)

One page opens after a new install, in each profile. **(new)** **Suggest rules**, on Settings' Rules pane, opens the page again.

- **(new)** The introduction explains that unused tabs close automatically and can be found again, and that the first week only shows what would have closed. It appears with or without suggested rules.
- **(new)** There's no box to name the profile. The helper gives every profile [Chrome's own name](#sharing-between-profiles), and would overwrite a typed one.
- **Pick a few rules.** Layby suggests up to four from the tabs that are open, all ticked. The button says what will happen: "Add 4 rules and start". With none ticked, it says "Start without rules".
- **(new)** A site with two or more tabs gets its own group, closing after 3 days. A `localhost` tab closes after 12 hours, search results after 2 hours, and a calendar is pinned. A site is left out when a tab rule already covers any of its tabs.
- Under **Links from other apps**, the page says what setting them up does and needs. **Set this up next** is a checkbox, off to begin with. If ticked, the Links section opens next, at its next step.
- **(new)** The Rules pane then says how many rules were added, with **Undo**.
- Closing the page adds nothing, and Layby still works.

**Done when**
- Nothing about the tabs changes until the button is pressed.
- Only ticked rules are added.

---

## Look and feel

| | |
| --- | --- |
| Name | Layby, a place at the side of the road to stop for a while |
| Logo | A side track leaving the main line, which also looks a little like a tab: [logo.svg](logo.svg) |
| Main colour | Lime `#E4F222` with near-black `#0C0A08` on top |
| Lime as text | `#5A6100` in light mode, because lime on white is too faint. Lime itself in dark mode |
| Font | Hanken Grotesk |
| Icons | Lucide |
| Modes | Light and dark, following the system |

- Lime marks the main button and the current selection, and nothing else.
- Normal things stay quiet. There are no badges, streaks or statistics pages.
- Labels say what happens: "Move", "Always pin this site", "Snooze until Friday, 2:00 pm".

The full design guide is [DESIGN.md](DESIGN.md). Before any store release, shift the lime slightly, because another company already uses this exact shade. The name has had a web search but no trademark check.

## How it's built

**The extension** runs separately in each Chrome profile. It does everything except passing rules, links and tabs between profiles.

**The helper** is a small program on your computer that Chrome starts and talks to directly (Chrome calls this native messaging). It passes messages between the profiles, and makes no network requests.

```mermaid
flowchart LR
  A[Layby in Acme] <--> H[Helper on your computer]
  B[Layby in Freelance] <--> H
  C[Layby in Home] <--> H
```

An open-source extension, [Tabstack](https://github.com/Ruyven/tabstack), describes the same arrangement working on macOS and Linux, including sending listed sites to a profile. Its description has been read, but it hasn't been run. It's the best reference for the helper.

**What's stored where**

| Data | Where |
| --- | --- |
| Open, snoozed and closed tabs | In IndexedDB through `idb`, in that profile only |
| Rules, groups, order and time limits | In Chrome's extension storage in each profile. The helper shares them between profiles, and each keeps its own copy |
| The newest shared rules, and each profile's id, name and folder | In the browser's data folder, [written by the helper](../helper/README.md#what-is-written-where) |
| When Layby was installed, and when the computer last woke | In extension storage, in that profile only |

macOS and Linux come first.

### Tools

| Job | Tool |
| --- | --- |
| Packages | Bun |
| Builds, linting, formatting, type checks, unit tests | Vite+, which bundles Vite, Oxlint, Oxfmt, tsrs (the type checker) and Vitest behind one command, `vp` |
| Extension structure | WXT, which builds with Vite |
| Interface | React with React Compiler |
| Controls | Base UI, styled with CSS Modules from the mocks' colours and sizes |
| Icons and font | `lucide-react` and Hanken Grotesk, bundled in |
| Live tab data | A small store on React's `useSyncExternalStore`, refreshed when saved records change |
| Rules and settings | Chrome's extension storage, checked with Valibot |
| Search, snooze times, dragging and pattern matching | Our own code |
| Tests in a real browser | Playwright with Chromium |
| Helper | Runs on Bun, compiled to one file per supported system and installed from GitHub releases |

**The everyday commands:** `vp check` for formatting, linting and types, `vp test` for unit tests, `vp run dev` or `vp run build` for the extension, and `vp run e2e` for the browser tests. The ones with `run` are scripts that call WXT, because it has its own commands and doesn't use `vp dev` or `vp build`.

**Why WXT:** each part of the extension has a set place, the manifest is generated, and it reloads while you work. Extension.js reloads too, but leaves the folder layout to us.

**Why Bun for the helper:** it can share the rule code with the extension. If it causes trouble, rewrite only the helper in Go.

A small trial build of this stack worked in Chromium 161 on Linux, with Vite+ 1.12, WXT 0.21.5 and Bun 1.5: live tabs, a styled dropdown, the in-page card, React Compiler, and messages to and from a Bun helper. The helper answered in about 10 ms and used about 17 MB of memory. Its file was 40 MB with Bun's experimental `--trim` option, which has to be built separately on Mac and Linux, and 161 MB with the standard build.

### Code layout

```text
layby/
  extension/
    src/
      entrypoints/   background, popup, Settings, welcome page and card. Thin files only
      features/      one folder per feature
      tabs/          saved tab records, comparison with Chrome, actions and undo
      ui/            shared buttons, dropdowns and colours
      chrome/        the only code that calls Chrome
  helper/            the program that connects profiles
  shared/            settings, rules, closing times, snooze times. No Chrome, no React
```

Three rules keep it tidy, and `vp check` enforces them:
- Only `chrome/` calls Chrome. The background file in `entrypoints/` is the one exception.
- A feature never imports from another feature. Shared code moves to `shared/`, `ui/` or `tabs/`.
- `shared/` stays plain TypeScript, so it can be tested without a browser.

### What Chrome allows

| Fact | What it means for Layby |
| --- | --- |
| Chrome 121 added `lastAccessed`. It records when you switched to a tab. A restart resets it for tabs you opened in the background and never visited | Layby doesn't use it. It saves its own last-used time, and counts a tab it has no record of as used now |
| Chrome 127 is the first that lets an ordinary extension open its popup (`action.openPopup`) | Layby needs Chrome 127, for Alt+S |
| An extension's background code stops after about 30 seconds idle | Everything must be saved straight away, never held in memory |
| Timers can be lost when Chrome restarts | Layby sets them again on every start |
| Timers can run every 30 seconds at most | Closing and snoozing are accurate to about a minute |
| Changes to tabs, and opening one, fail while you're dragging a tab | Layby tries again after you let go, and the popup says to try again |
| Chrome says nothing about unsaved text in a page | Layby [looks for typed text](#typed-text) itself. Unloading then loses anything it didn't see |
| Closing a page with unsaved text can make Chrome switch to it and ask "Leave site?" | The close stays pending until you answer |
| A second request to close a page that's still asking closes it without an answer | Layby never asks twice |

See [what the restart experiment showed](DECISIONS.md#what-the-restart-experiment-showed) and [what the closing and moving experiment showed](DECISIONS.md#what-the-closing-and-moving-experiment-showed).

**Why the card is inside the page:** both ways were tested in Chromium 161 on Linux. When an extension opens its own toolbar popup, the popup takes the keyboard, and it closes as soon as you click the page. A card inside the page did neither.

### Updating

- **(new)** Replace Layby's files in the folder it's loaded from, and each open profile reloads it by itself within about two minutes. It needs no helper.
- **(new)** It looks at its manifest once a minute, and reloads when two looks in a row find the same other version, older or newer. Files replaced without a new version number don't count.
- **(new)** It reloads once for a version. If that didn't bring it, it doesn't try again.
- **(new)** Coming from version 1, press **Reload** on Chrome's extensions page once in each profile.

### Permissions and privacy

- Layby asks to see tab titles and addresses, manage tab groups, store data, set timers and talk to its helper.
- The helper reads [a little from Chrome's data folder](../helper/README.md#what-it-reads-from-chromes-folder), to find and name each profile.
- **(new)** The `favicon` permission lets Layby show page icons from Chrome's own store without making network requests.
- **(new)** The `webNavigation` permission tells Layby how each page was opened, which is how it knows a link from another app.
- **(new)** The `scripting` permission lets Layby put its card in a page and check for typed text, on sites you've given it access to. It adds no warning.
- **(new)** The `offscreen` permission lets Layby open a hidden page to see [whether its files were replaced](#updating). It adds no warning.
- **(new)** Layby is off in incognito windows. It only records tabs in normal windows.
- Nothing leaves your computer. There's no account, server or usage tracking.

**Access to web pages is optional.**

- **(new)** Layby explains website access before you can continue to Chrome's warning. This can happen during link setup, when you choose to show the card, or when you choose [**Check for typed text**](#typed-text) in the popup. It never happens at install.
- Chrome describes it as being able to read and change your data on all websites. The card needs it, and so does closing a tab without asking.
- Layby adds the card to a page only when it has something to ask. **(new)** Otherwise it looks into a page only to check for typed text before closing it.
- If you say no, tab rules, snoozing, sharing, link rules and Move still work. Questions appear as a mark on the toolbar icon, and overdue tabs [wait for you](#typed-text).

## Differences from the mocks

- **No "1 back, 3 closed. Undo" message.** It belongs to the demo clock. Closed tabs says why each one closed, and Undo stays with your own last action.
- **The demo clock acts as if the computer stayed on all night**, so tabs have already closed by 9 am. After a sleep or restart, they'd still be open with 2 hours left.
- **The first-run page has no name box.** [First run](#10-first-run)
- **Cards don't name this profile.** They say "Opened here" and "Moved here".
- **"Close these sooner?"** isn't built.
- **Links may flash in the wrong profile first.** The prototype opens them straight in the right one. In Chrome, the link opens first and Layby then moves it.
- **The prototype gets some rarer cases on the Links screen wrong.** Build what the spec says:
  - With link handling off, link rules do nothing at all, including their pin and group actions.
  - Without the card, "Wrong profile?" and "already open" both show as a mark on the toolbar icon, and clicking it shows the question.
  - If the helper isn't answering, Move says so, and its button opens Settings at Profiles, whether link handling is on or off.
  - "Command copied" appears only once the copy has worked.
- **The line of text under the browser on the Links screen**, the demo clock, the link buttons and the "Show links when" buttons are only there to explain the prototype.

### Not drawn yet

- Renaming a profile after the first run.
- **(new)** The first week's list of tabs Layby would have closed. It's built like the closed list, without a mock.
- **(new)** [Ready to close](#typed-text), the question at the top of the popup, and the **Suggest rules** button. They're built without mocks.

## Open questions

1. **Can Layby tell that a link came from another app?** Yes on Linux, [tested in Chromium 161](DECISIONS.md#what-the-link-experiment-showed). Chrome's source code uses the same path on macOS, but that still needs a check on a Mac. If it fails there, the helper could become your default browser and pass links on. That's certain, but it's a bigger thing to ask of people.
2. **How does Layby know a pipeline has finished?** It needs access to your GitLab site. The suggestion is to ask for that one site the first time you use the option, and build it last. Not built.
3. **How does it recognise "You need access" pages?** **(new)** By the title, for now. Sites whose title doesn't say so get the ordinary 8-second question.

## Build order

1. **A quick experiment** for open question 1, with throwaway code. Done on Linux, and still to check on macOS.
2. **Popup, closed tabs and search.** Layby records what you close, but closes nothing itself.
3. **Rules, groups, pinning and order.**
4. **Automatic closing and dormant tabs.** The first week, when nothing closes, comes with it.
5. **Snooze by time.**
6. **The helper**, built alongside steps 3 to 5, then Move, link rules, "Wrong profile?" and already-open links.
7. **Suggestions**, first run, and snoozing until a pipeline finishes.

Steps 2 to 6 are built, and 2 to 5 are useful without the helper. From step 7, first run and closing duplicates are built. Version 2 leaves out "Close these sooner?" and snoozing until a pipeline finishes.

## Later, maybe, and no

**After version 1**
- Interrupt key: one press parks what you're doing, and another brings it back.

**Maybe**
- Tabs opened by AI agents: grouped by session, and cleaned up afterwards.
- Unloading dormant tabs to save memory. The page reloads when you return, so half-typed text could be lost.
- Saving unfinished text on sites you choose.

**Decided against**
- A Slack integration, a morning window, a "production is red" warning, ticket bundles and a weekly summary page. Layby manages your tabs, not your day.

## All mocks

Each page opens in that state and stays clickable.

| Screen | Page | Picture |
| --- | --- | --- |
| Full prototype | [open](mocks/index.html) | [view](mocks/tabs.png) |
| Dark mode | [open](mocks/dark.html) | [view](mocks/dark.png) |
| Search | [open](mocks/search.html) | [view](mocks/search.png) |
| Closed tabs | [open](mocks/closed.html) | [view](mocks/closed.png) |
| Closed tabs, cleared | [open](mocks/closed-cleared.html) | [view](mocks/closed-cleared.png) |
| Move to another profile | [open](mocks/move.html) | [view](mocks/move.png) |
| Snooze | [open](mocks/snooze.html) | [view](mocks/snooze.png) |
| Tab back from snooze | [open](mocks/back.html) | [view](mocks/back.png) |
| Pinned tab | [open](mocks/pinned.html) | [view](mocks/pinned.png) |
| Dormant group | [open](mocks/dormant.html) | [view](mocks/dormant.png) |
| Link: wrong profile? | [open](mocks/link-wrong-profile.html) | [view](mocks/link-wrong-profile.png) |
| Link: moved | [open](mocks/link-moved.html) | [view](mocks/link-moved.png) |
| Link: no access | [open](mocks/link-no-access.html) | [view](mocks/link-no-access.png) |
| Link: already open | [open](mocks/link-already-open.html) | [view](mocks/link-already-open.png) |
| Rules | [open](mocks/rules.html) | [view](mocks/rules.png) |
| Rule editor | [open](mocks/rule-editor.html) | [view](mocks/rule-editor.png) |
| New rule | [open](mocks/rule-new.html) | [view](mocks/rule-new.png) |
| Link rule | [open](mocks/rule-link.html) | [view](mocks/rule-link.png) |
| Pin rule | [open](mocks/rule-pin.html) | [view](mocks/rule-pin.png) |
| Links: off | [open](mocks/links-off.html) | [view](mocks/links-off.png) |
| Links: install the helper | [open](mocks/links-helper.html) | [view](mocks/links-helper.png) |
| Links: before Chrome's warning | [open](mocks/links-access.html) | [view](mocks/links-access.png) |
| Links: helper not answering | [open](mocks/links-helper-lost.html) | [view](mocks/links-helper-lost.png) |
| First run | [open](mocks/first-run.html) | [view](mocks/first-run.png) |
