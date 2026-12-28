# Layby

<img src="docs/logo.svg" alt="" width="64">

A Chrome extension that looks after your tabs so you don't have to. Tabs you stop using close by themselves and can be found again. Snoozed tabs come back when you need them. Rules sort the rest, and links from other apps open in the right Chrome profile.

![The Layby popup, listing tabs by when they close](docs/mocks/tabs.png)

**Status:** designed, not built. The extension loads and shows its name, and nothing more. The picture is from a clickable prototype.

| Read | For |
| --- | --- |
| [HANDOFF.md](HANDOFF.md) | Where things stand and what to do next |
| [Product](PRODUCT.md) | Who Layby is for and what must stay true |
| [Spec](docs/SPEC.md) | What Layby does, screen by screen |
| [Decisions](docs/DECISIONS.md) | What was chosen, why, and what was turned down |
| [Design](docs/DESIGN.md) | Colours, type, controls and wording |
| [AGENTS.md](AGENTS.md) | Commands and code rules |

## Set up

Install [Vite+](https://viteplus.dev/guide/), which provides the `vp` command. It fetches the right Node and Bun by itself.

```sh
vp install
vp run dev
```

`vp run dev` rebuilds as you edit. If it doesn't open a browser by itself, load the extension by hand: open `chrome://extensions`, turn on Developer mode, choose **Load unpacked**, and pick `extension/.output/chrome-mv3-dev`.
