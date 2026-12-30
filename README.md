# Layby

<img src="docs/logo.svg" alt="" width="64">

Layby is a Chrome extension that groups your tabs by rules, closes the ones you stop using and finds any closed tab again.

## Install

You need Chrome or Chromium 127 or newer, or Helium built on Chromium 127 or newer.

1. Download **[layby-chrome.zip](https://github.com/mayberuk/layby/releases/latest/download/layby-chrome.zip)**. Don't use GitHub's "Source code" zip or the green **Code** button: neither holds an extension you can load.
2. Unzip it into a folder of its own. Double-clicking does that on a Mac; on Windows, right-click it and choose **Extract All**. Put the folder somewhere you'll keep it, such as Documents. Chrome runs Layby from that folder, so don't delete or move it.
3. In Chrome, type `chrome://extensions` in the address bar and press Enter. GitHub can't link to it.
4. Turn on **Developer mode**, at the top right, and leave it on.
5. Press **Load unpacked**, at the top left, and pick the unzipped folder: the one with `manifest.json` directly inside. If Chrome says the manifest file is missing, open the folder and pick the one inside it.

   ![Chrome's extensions page: Developer mode is the switch at the top right, Load unpacked the button at the top left](docs/install/load-unpacked.png)

6. Pin Layby: press the puzzle-piece button beside the address bar, then the pin next to Layby, if it isn't pinned already.

A tab headed **Welcome to Layby** opens by itself. Keep or untick the rules it suggests, then press the button at the bottom. It mostly needs two or more tabs on a site to suggest one; if it suggests none, press **Start**. Layby's Rules page opens, and you're done. A **!** beside Profiles there is expected without [the helper](#the-helper). Nothing closes in the first week: Layby only shows what it would have closed.

![The welcome page that opens after installing](docs/install/welcome.png)

## The helper

You only need the helper if you use more than one Chrome profile. With it, your profiles share one set of rules, search finds tabs in your other profiles, you can move a tab to another profile, and links from other apps can open in the profile you choose. Without it, each profile keeps its own rules and everything else works.

It runs on macOS (Apple silicon or Intel) and x64 Linux, not Windows, and works with Chrome, Chrome Beta, Chromium and Helium. Install Layby in each profile as above, then run this once in a terminal:

```sh
curl -fsSL https://github.com/mayberuk/layby/releases/latest/download/install.sh | sh
```

[The helper's README](helper/README.md) says what it reads and writes, and how to check it.

## Update

A Chrome Web Store version comes later. Until then, update by hand.

Download the [new zip](https://github.com/mayberuk/layby/releases/latest/download/layby-chrome.zip), unzip it, and copy the files inside it into the folder Chrome runs Layby from, replacing the old ones. Each profile reloads Layby by itself within about two minutes. If you have the helper, run its install command again too.

## Remove

Removing Layby deletes its rules, snoozed tabs and closed-tabs list.

1. If you installed the helper, run `~/.layby/layby-helper uninstall`, then delete the `~/.layby` folder.
2. In each profile, open `chrome://extensions` and press **Remove** on Layby.
3. Delete the unzipped folder.

The helper's copy of your profiles and rules stays in a `Layby` folder in the browser's data folder. [The helper's README](helper/README.md#what-is-written-where) says where.

## What it does

Layby also pins tabs by rules and brings snoozed ones back.

Layby never takes tabs out of your groups: it never ungroups, and deleting a rule leaves its tabs grouped. It asks before closing a tab with typed text, or one it can't check. It can check only with access to your websites, which is optional, so without it unused tabs wait for your answer.

| Read | For |
| --- | --- |
| [HANDOFF.md](HANDOFF.md) | Where things stand and what to do next |
| [Product](PRODUCT.md) | Who Layby is for and what must stay true |
| [Spec](docs/SPEC.md) | What Layby does, screen by screen |
| [Decisions](docs/DECISIONS.md) | What was chosen, why, and what was turned down |
| [Design](docs/DESIGN.md) | Colours, type, controls and wording |
| [AGENTS.md](AGENTS.md) | Commands and code rules |

## Known limits

- After you close the last window while Chrome keeps running, as on a Mac, and reopen it, Layby doesn't recognise its Dormant group. The pages still load when clicked, but they don't leave the group.
- A page that draws its text on a canvas may look empty to Layby and close without asking. Ticked boxes, choices from lists, dates and chosen files aren't looked at.

## Open links in the right profile

Set up the helper as above first.

1. Open Settings in the profile that links from other apps open in now. Under **Links**, turn on **Open each link in the right profile**. The switch is separate in each profile, so turn it on in every one that may get a link.
2. Press **New link rule**, say which site or address it's for, pick the profile it opens in, and press **Done**.
3. Click such a link in another app. It may show in the first profile for a moment, then opens in the one you chose.

Without the helper, or if the other profile doesn't answer, the link stays where Chrome opened it.

A link no rule covers asks "Wrong profile?". With access to your websites it asks in a small card on the page, and otherwise in the popup, with a mark on Layby's icon.

## Set up for development

Install [Vite+](https://viteplus.dev/guide/), which provides the `vp` command. It fetches the right Node and Bun by itself.

```sh
vp install
vp run dev
```

`vp run dev` rebuilds as you edit. If it doesn't open a browser by itself, load the extension by hand: open `chrome://extensions`, turn on Developer mode, choose **Load unpacked**, and pick `extension/.output/chrome-mv3-dev`.

To build the extension and the helper from a checkout and install the helper, run this in the Layby folder:

```sh
vp install && vp run helper:install
```

Then load `extension/.output/chrome-mv3` as an unpacked extension in each profile. On a Mac, press Cmd+Shift+. in the file picker to show the hidden `.output` folder. Chrome runs the helper from this checkout, so run the command again if you move or delete it.
