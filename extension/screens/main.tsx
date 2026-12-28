import { newShared } from "@layby/shared";
import { createRoot } from "react-dom/client";
import { saveProfiles } from "../src/chrome/session";
import { saveSettings } from "../src/chrome/settings";
import { openStore } from "../src/chrome/store";
import { Popup } from "../src/entrypoints/popup/Popup";
import { RulesPage } from "../src/entrypoints/rules/RulesPage";
import { features } from "../src/features";
import { startBackground } from "../src/tabs/start";
import { pretendChrome } from "../src/testing/pretend-chrome";
import "../src/ui/base.css";
import { NOW, type Scene, scenes } from "./scenes";

const root = createRoot(document.getElementById("root")!);
const [name = "", theme] = location.pathname.split("/").filter(Boolean);

function setTheme(isDark: boolean): void {
  document.documentElement.style.colorScheme = isDark ? "dark" : "light";
  const rules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]);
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

async function play(scene: Scene): Promise<void> {
  // Frames on "/" share an origin, so each scene needs channel names of its own.
  const Channel = BroadcastChannel;
  globalThis.BroadcastChannel = class extends Channel {
    constructor(channel: string) {
      super(`${location.pathname}:${channel}`);
    }
  };
  const pretend = pretendChrome({ now: NOW, windows: scene.windows });
  if (scene.rules) {
    const { rules: shared, linksOn } = scene;
    await saveSettings({ version: 1, installedAt: NOW, shared, linksOn });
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
      <RulesPage />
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
    document.querySelector("[data-popup], [data-rules]")?.textContent?.includes(scene.shows),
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
