# Layby

<img src="docs/logo.svg" alt="" width="64">

Layby is a Chrome extension that groups and pins your tabs by rules, closes the ones you stop using, brings snoozed ones back and finds any closed tab again. With its small helper installed, your Chrome profiles share one set of rules, and links from other apps can open in the profile you choose. Moving tabs between profiles by hand isn't built yet.

Layby never takes tabs out of your groups: it never ungroups, and deleting a rule leaves its tabs grouped. A tab it closes for being unused loses any text typed in it.

![The Layby popup, listing tabs by when they close](docs/mocks/tabs.png)

The picture is from the clickable prototype.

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

## Set up

Install [Vite+](https://viteplus.dev/guide/), which provides the `vp` command. It fetches the right Node and Bun by itself.

```sh
vp install
vp run dev
```

`vp run dev` rebuilds as you edit. If it doesn't open a browser by itself, load the extension by hand: open `chrome://extensions`, turn on Developer mode, choose **Load unpacked**, and pick `extension/.output/chrome-mv3-dev`.

## Share rules between profiles

This builds Layby and installs the [helper](helper/README.md), on Linux or macOS. Run it in a terminal, in the Layby folder:

```sh
vp install && vp run helper:install
```

Then, in each profile, open `chrome://extensions`, turn on Developer mode, choose **Load unpacked**, and pick `extension/.output/chrome-mv3`. On a Mac, press Cmd+Shift+. in the file picker to show the hidden `.output` folder. Chrome runs the helper from this checkout, so run the command again if you move or delete it.

## Open links in the right profile

Set up the helper as above first.

1. Open the Rules page in the profile that links from other apps open in now. Under **Links from other apps**, press **Turn on**. The switch is separate in each profile, so turn it on in every one that may get a link.
2. Press **New link rule**, say which site or address it's for, pick the profile it opens in, and press **Done**.
3. Click such a link in another app. It may show in the first profile for a moment, then opens in the one you chose.

Without the helper, or if the other profile doesn't answer, the link stays where Chrome opened it.
