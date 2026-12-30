import { newShared } from "@layby/shared";
import { createRoot } from "react-dom/client";
import { saveProfiles } from "../src/chrome/session";
import { saveSettings } from "../src/chrome/settings";
import { openStore } from "../src/chrome/store";
import { mountCard } from "../src/entrypoints/card/mount";
import { Popup } from "../src/entrypoints/popup/Popup";
import { Settings } from "../src/entrypoints/rules/Settings";
import { features } from "../src/features";
import type { Feature } from "../src/tabs/feature";
import type { Card } from "../src/tabs/messages";
import { startBackground } from "../src/tabs/start";
import { pretendChrome } from "../src/testing/pretend-chrome";
import "../src/ui/base.css";
import { NOW, type Scene, scenes } from "./scenes";

const root = createRoot(document.getElementById("root")!);
const [name = "", theme] = location.pathname.split("/").filter(Boolean);

function setTheme(isDark: boolean, sheets: StyleSheetList = document.styleSheets): void {
  document.documentElement.style.colorScheme = isDark ? "dark" : "light";
  const rules = [...sheets].flatMap((sheet) => [...sheet.cssRules]);
  // Rules found inside others are added to the end, so they're visited too.
  for (const rule of rules) {
    if (rule instanceof CSSGroupingRule) rules.push(...rule.cssRules);
    if (
      rule instanceof CSSMediaRule &&
      rule.media.mediaText.includes("prefers-color-scheme: dark")
    ) {
      rule.media.mediaText = isDark ? "all" : "not all";
    }
  }
}

function until<T>(found: () => T | null | undefined | false): Promise<T> {
  return new Promise((resolve) => {
    const look = () => {
      const result = found();
      if (!result) return;
      watcher.disconnect();
      resolve(result);
    };
    const watcher = new MutationObserver(look);
    watcher.observe(document.body, { subtree: true, childList: true, characterData: true });
    look();
  });
}

// React ignores a value set the ordinary way.
function typeInto(input: HTMLInputElement, text: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** Keeps each answer a card sends where the browser tests can read it. */
const cardAnswers: Feature = {
  name: "card-answers",
  direct(_keeper, message) {
    const sent = (document.body.dataset.sent ?? "") + JSON.stringify(message);
    document.body.dataset.sent = sent;
    return Promise.resolve(
      "key" in message && message.key === "refused"
        ? { ok: false, problem: "refused" }
        : { ok: true, undo: null },
    );
  },
};

/** A made-up page someone is typing in when the card arrives. */
async function playOnPage(cards: Card[]): Promise<void> {
  // The pretend Chrome holds long timeouts back, and the card's countdown has to run on the page's.
  const timers = {
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
  };
  const realNow = Date.now;
  const pretend = pretendChrome({ now: NOW, windows: [[{ url: "https://docs.example.com" }]] });
  await pretend.start(() => startBackground([cardAnswers]));
  await pretend.settle();
  Object.assign(window, timers);
  Date.now = realNow;
  setTheme(theme === "dark");
  document.body.style.cssText =
    "background: var(--surface); padding: 48px; min-height: 100vh; box-sizing: border-box";
  root.render(
    <main>
      <h1>Offsite ideas</h1>
      <p>docs.example.com/offsite</p>
      <textarea aria-label="Notes" rows={4} cols={40} />
    </main>,
  );
  (await until(() => document.querySelector("textarea"))).focus();
  for (const card of cards) setTheme(theme === "dark", mountCard(card, "open").styleSheets);
  await document.fonts.ready;
  document.documentElement.dataset.scene = name;
}

async function play(scene: Scene): Promise<void> {
  if (scene.cards) return playOnPage(scene.cards);
  // Frames on "/" share an origin, so each scene needs channel names of its own.
  const Channel = BroadcastChannel;
  globalThis.BroadcastChannel = class extends Channel {
    constructor(channel: string) {
      super(`${location.pathname}:${channel}`);
    }
  };
  const pretend = pretendChrome({ now: NOW, windows: scene.windows });
  // What Settings reads about Layby itself, which the pretend Chrome has no part of.
  // By name, because only `src/chrome/` may use the global.
  const api = Reflect.get(globalThis, "chrome") as { runtime: object; commands: object };
  Object.assign(api.runtime, { getManifest: () => ({ version: "2.0.0" }) });
  Object.assign(api.commands, {
    getAll: () =>
      Promise.resolve([
        { name: "_execute_action", shortcut: "Alt+L" },
        { name: "snooze", shortcut: "Alt+S" },
      ]),
  });
  if (scene.rules) {
    const { rules: shared, linksOn } = scene;
    await saveSettings({ version: 1, installedAt: scene.installedAt ?? NOW, shared, linksOn });
  } else {
    const installedAt = scene.installedAt ?? NOW - 30 * 24 * 60 * 60_000;
    await saveSettings({ version: 1, installedAt, shared: scene.shared ?? newShared() });
  }
  const start = () => pretend.start(() => startBackground(features));
  await start();
  // Layby counts a tab it has no record of as used now, so it starts again once it has these ages.
  const used = new Map(scene.windows.flat().map((tab) => [tab.url, tab.lastAccessed]));
  const first = await openStore();
  const recorded = await first.open();
  await first.write({
    put: recorded.map((tab) => ({ ...tab, lastUsed: used.get(tab.url) ?? NOW })),
  });
  await start();
  const store = await openStore();
  await store.write({ put: [...scene.closed, ...(scene.snoozed ?? [])] });
  await pretend.settle();
  const marked = (await store.open()).flatMap((tab) => {
    const mark = scene.marks?.[tab.title];
    return mark ? [{ ...tab, ...mark }] : [];
  });
  await store.write({ put: marked });
  await pretend.settle();
  // Once the background code has had its own say.
  if (scene.profiles) await saveProfiles(scene.profiles);
  if (scene.unreadable) pretend.fail("database.open");

  setTheme(theme === "dark");
  document.body.style.cssText =
    "background: var(--page); padding: 24px; min-height: 100vh; box-sizing: border-box";
  if (scene.at) history.replaceState(null, "", `#${scene.at}`);
  if (scene.rules) document.body.style.padding = "0";
  root.render(
    scene.rules ? (
      <Settings />
    ) : (
      <div
        style={{
          width: 372,
          margin: "0 auto",
          overflow: "hidden",
          borderRadius: 12,
          boxShadow:
            "0 14px 36px color-mix(in srgb, var(--ink) 12%, transparent), 0 0 0 1px var(--line)",
        }}
      >
        <Popup />
      </div>
    ),
  );
  if (scene.type) typeInto(await until(() => document.querySelector("input")), scene.type);
  await until(() =>
    document.querySelector("[data-popup], [data-settings]")?.textContent?.includes(scene.shows),
  );
  await document.fonts.ready;
  document.documentElement.dataset.scene = name;
}

const scene = scenes[name];
if (scene) {
  void play(scene);
} else if (name) {
  root.render(<p>No scene at {location.pathname}.</p>);
} else {
  root.render(
    Object.keys(scenes).map((each) => (
      <section key={each} style={{ display: "flex", flexWrap: "wrap", gap: 16, padding: 16 }}>
        {[`/${each}`, `/${each}/dark`].map((path) => (
          <iframe key={path} src={path} title={path} width={430} height={620} />
        ))}
      </section>
    )),
  );
}
